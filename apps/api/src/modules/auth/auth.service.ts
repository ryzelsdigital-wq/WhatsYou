import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import {
  buildOtpAuthUri,
  createRedactedLogger,
  decryptAes256Gcm,
  encryptAes256Gcm,
  generateNumericOtp,
  generateRandomToken,
  generateTotpSecret,
  safeEqualHex,
  sha256Hex,
  verifyTotpCode,
} from '@replymate/core';
import { runWithoutTenantScope } from '@replymate/database';
import type {
  AcceptInviteInput,
  AuthUserDto,
  LoginInput,
  ResendOtpInput,
  VerifyOtpInput,
} from '@replymate/shared';
import { workspaceCanReply } from '@replymate/shared';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';
import { UsageService } from '../usage/usage.service';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';

const logger = createRedactedLogger('api-auth');
const OTP_TTL_MINUTES = 10;
const OTP_RESEND_COOLDOWN_SECONDS = 30;

interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

interface RefreshJwtPayload {
  sub: string;
  familyId: string;
  type: 'refresh';
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(QueuesService) private readonly queues: QueuesService,
    @Inject(UsageService) private readonly usageService: UsageService,
  ) {}

  private nextLoginOtpCode(): string {
    const env = getApiEnv();
    if (env.NODE_ENV === 'development' && env.DEV_STATIC_OTP) {
      return env.DEV_STATIC_OTP;
    }
    return generateNumericOtp(6);
  }

  async login(
    input: LoginInput,
    meta: RequestMeta,
  ): Promise<{
    otpRequired: true;
    authMethod: 'TOTP' | 'TOTP_SETUP';
    challengeToken: string;
    expiresInSeconds: number;
    totpSetup?: { secret: string; otpauthUrl: string };
  }> {
    const user = await runWithoutTenantScope({ role: 'SYSTEM_WORKER' }, () =>
      this.prisma.raw.user.findUnique({
        where: { email: input.email.toLowerCase() },
        include: {
          tenant: {
            select: { id: true, status: true },
          },
        },
      }),
    );

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    const passwordValid = await bcrypt.compare(input.password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedException('Invalid email or password.');
    }

    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Your account is not active. Please accept your invite or contact admin.');
    }

    if (user.role !== 'SUPER_ADMIN') {
      if (!user.tenant || user.tenant.status === 'SUSPENDED' || user.tenant.status === 'CANCELLED') {
        throw new ForbiddenException('Your workspace is suspended. Contact your administrator.');
      }
    }

    const env = getApiEnv();
    const challengeToken = generateRandomToken(32);
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);
    const hasTotp = Boolean(
      user.totpEnabled && user.totpEncryptedSecret && user.totpSecretIv && user.totpSecretAuthTag,
    );

    const pendingSecret = hasTotp ? null : generateTotpSecret();
    const encryptedPending = pendingSecret
      ? encryptAes256Gcm(pendingSecret, env.ENCRYPTION_MASTER_KEY)
      : null;

    await this.prisma.raw.$transaction(async (tx) => {
      await tx.emailOtp.updateMany({
        where: {
          userId: user.id,
          purpose: 'LOGIN_OTP',
          consumedAt: null,
        },
        data: { consumedAt: new Date() },
      });

      await tx.emailOtp.create({
        data: {
          userId: user.id,
          tenantId: user.tenantId,
          challengeTokenHash: sha256Hex(challengeToken),
          codeHash: sha256Hex(hasTotp ? 'TOTP' : 'TOTP_SETUP'),
          purpose: 'LOGIN_OTP',
          authMethod: hasTotp ? 'TOTP' : 'TOTP_SETUP',
          pendingTotpCiphertext: encryptedPending?.ciphertext ?? null,
          pendingTotpIv: encryptedPending?.iv ?? null,
          pendingTotpAuthTag: encryptedPending?.authTag ?? null,
          expiresAt,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorUserId: user.id,
          actorRole: user.role,
          action: 'LOGIN_OTP_ISSUED',
          resourceType: 'User',
          resourceId: user.id,
          ipAddress: meta.ipAddress ?? null,
        },
      });
    });

    logger.info(
      { userId: user.id, tenantId: user.tenantId, authMethod: hasTotp ? 'TOTP' : 'TOTP_SETUP' },
      'Authenticator challenge issued',
    );

    return {
      otpRequired: true,
      authMethod: hasTotp ? 'TOTP' : 'TOTP_SETUP',
      challengeToken,
      expiresInSeconds: OTP_TTL_MINUTES * 60,
      ...(pendingSecret
        ? {
            totpSetup: {
              secret: pendingSecret,
              otpauthUrl: buildOtpAuthUri({
                secret: pendingSecret,
                email: user.email,
                issuer: 'ReplyMate',
              }),
            },
          }
        : {}),
    };
  }

  async resendOtp(input: ResendOtpInput): Promise<{ expiresInSeconds: number }> {
    const challengeHash = sha256Hex(input.challengeToken);
    const otpRecord = await this.prisma.raw.emailOtp.findUnique({
      where: { challengeTokenHash: challengeHash },
      include: { user: true },
    });

    if (!otpRecord || otpRecord.consumedAt) {
      throw new BadRequestException('OTP session is invalid or already completed.');
    }

    if (otpRecord.authMethod === 'TOTP' || otpRecord.authMethod === 'TOTP_SETUP') {
      return { expiresInSeconds: OTP_TTL_MINUTES * 60 };
    }

    const elapsedSeconds = (Date.now() - otpRecord.createdAt.getTime()) / 1000;
    if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
      throw new BadRequestException('Please wait a few seconds before requesting a new code.');
    }

    const newCode = this.nextLoginOtpCode();
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

    await this.prisma.raw.emailOtp.update({
      where: { id: otpRecord.id },
      data: {
        codeHash: sha256Hex(newCode),
        attempts: 0,
        expiresAt,
        createdAt: new Date(),
      },
    });

    await this.queues.enqueueEmail({
      kind: 'SEND_LOGIN_OTP',
      tenantId: otpRecord.tenantId,
      toEmail: otpRecord.user.email,
      recipientName: otpRecord.user.name,
      otpCode: newCode,
      expiresMinutes: OTP_TTL_MINUTES,
    });

    return { expiresInSeconds: OTP_TTL_MINUTES * 60 };
  }

  async verifyOtp(
    input: VerifyOtpInput,
    meta: RequestMeta,
  ): Promise<{ accessToken: string; refreshToken: string; user: AuthUserDto }> {
    const env = getApiEnv();
    const challengeHash = sha256Hex(input.challengeToken);
    const otpRecord = await this.prisma.raw.emailOtp.findUnique({
      where: { challengeTokenHash: challengeHash },
      include: {
        user: {
          include: {
            tenant: {
              include: { plan: true },
            },
          },
        },
      },
    });

    if (!otpRecord || otpRecord.consumedAt) {
      throw new UnauthorizedException('Invalid or expired verification session.');
    }

    if (otpRecord.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Verification code expired. Please sign in again.');
    }

    if (otpRecord.attempts >= otpRecord.maxAttempts) {
      throw new UnauthorizedException('Maximum verification attempts exceeded. Please sign in again.');
    }

    const user = otpRecord.user;
    const isDevStaticBypass =
      env.NODE_ENV !== 'production' &&
      Boolean(env.DEV_STATIC_OTP) &&
      input.code === env.DEV_STATIC_OTP;

    let codeMatches = false;
    let shouldEnableTotpFromSetup = false;

    if (isDevStaticBypass) {
      codeMatches = true;
    } else if (otpRecord.authMethod === 'TOTP') {
      if (user.totpEncryptedSecret && user.totpSecretIv && user.totpSecretAuthTag) {
        const secret = decryptAes256Gcm(
          {
            ciphertext: user.totpEncryptedSecret,
            iv: user.totpSecretIv,
            authTag: user.totpSecretAuthTag,
          },
          env.ENCRYPTION_MASTER_KEY,
        );
        codeMatches = verifyTotpCode(secret, input.code, 1);
      }
    } else if (otpRecord.authMethod === 'TOTP_SETUP') {
      if (
        otpRecord.pendingTotpCiphertext &&
        otpRecord.pendingTotpIv &&
        otpRecord.pendingTotpAuthTag
      ) {
        const pendingSecret = decryptAes256Gcm(
          {
            ciphertext: otpRecord.pendingTotpCiphertext,
            iv: otpRecord.pendingTotpIv,
            authTag: otpRecord.pendingTotpAuthTag,
          },
          env.ENCRYPTION_MASTER_KEY,
        );
        codeMatches = verifyTotpCode(pendingSecret, input.code, 1);
        shouldEnableTotpFromSetup = codeMatches;
      }
    } else {
      codeMatches = safeEqualHex(sha256Hex(input.code), otpRecord.codeHash);
    }

    if (!codeMatches) {
      await this.prisma.raw.emailOtp.update({
        where: { id: otpRecord.id },
        data: { attempts: { increment: 1 } },
      });
      throw new UnauthorizedException('Incorrect 6-digit authenticator code.');
    }

    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is inactive.');
    }
    if (user.role !== 'SUPER_ADMIN' && (!user.tenant || user.tenant.status === 'SUSPENDED' || user.tenant.status === 'CANCELLED')) {
      throw new ForbiddenException('Workspace is suspended.');
    }

    const familyId = generateRandomToken(16);
    const { accessToken, refreshToken } = await this.issueTokenPair(user, familyId, meta);

    await this.prisma.raw.$transaction([
      this.prisma.raw.emailOtp.update({
        where: { id: otpRecord.id },
        data: { consumedAt: new Date() },
      }),
      this.prisma.raw.user.update({
        where: { id: user.id },
        data: {
          emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
          lastLoginAt: new Date(),
          ...(shouldEnableTotpFromSetup &&
          otpRecord.pendingTotpCiphertext &&
          otpRecord.pendingTotpIv &&
          otpRecord.pendingTotpAuthTag
            ? {
                totpEnabled: true,
                totpEncryptedSecret: otpRecord.pendingTotpCiphertext,
                totpSecretIv: otpRecord.pendingTotpIv,
                totpSecretAuthTag: otpRecord.pendingTotpAuthTag,
              }
            : {}),
        },
      }),
      this.prisma.raw.auditLog.create({
        data: {
          tenantId: user.tenantId,
          actorUserId: user.id,
          actorRole: user.role,
          action: 'LOGIN_SUCCEEDED',
          resourceType: 'User',
          resourceId: user.id,
          ipAddress: meta.ipAddress ?? null,
        },
      }),
    ]);

    const userDto = await this.buildAuthUserDto(user.id);
    return { accessToken, refreshToken, user: userDto };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    meta: RequestMeta,
  ): Promise<{ accessToken: string; refreshToken: string; user: AuthUserDto }> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token missing.');
    }

    const env = getApiEnv();
    let payload: RefreshJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<RefreshJwtPayload>(rawRefreshToken, {
        secret: env.JWT_REFRESH_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    if (payload.type !== 'refresh' || !payload.sub || !payload.familyId) {
      throw new UnauthorizedException('Malformed refresh token.');
    }

    const tokenHash = sha256Hex(rawRefreshToken);
    const stored = await this.prisma.raw.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            tenant: true,
          },
        },
      },
    });

    if (!stored) {
      throw new UnauthorizedException('Refresh session not found.');
    }

    if (stored.revokedAt !== null) {
      // Reuse detected: revoke entire token family immediately
      await this.prisma.raw.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException('Refresh token reuse detected. Please sign in again.');
    }

    if (stored.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Refresh token expired.');
    }

    const user = stored.user;
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is inactive.');
    }
    if (user.role !== 'SUPER_ADMIN' && (!user.tenant || user.tenant.status === 'SUSPENDED' || user.tenant.status === 'CANCELLED')) {
      throw new ForbiddenException('Workspace is suspended.');
    }

    await this.prisma.raw.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });

    const { accessToken, refreshToken } = await this.issueTokenPair(user, stored.familyId, meta);
    const userDto = await this.buildAuthUserDto(user.id);
    return { accessToken, refreshToken, user: userDto };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) return;
    const tokenHash = sha256Hex(rawRefreshToken);
    const stored = await this.prisma.raw.refreshToken.findUnique({
      where: { tokenHash },
    });
    if (stored) {
      await this.prisma.raw.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
  }

  async previewInvite(rawToken: string): Promise<{
    email: string;
    name: string;
    businessName: string;
    expiresAt: string;
  }> {
    const tokenHash = sha256Hex(rawToken);
    const invite = await this.prisma.raw.inviteToken.findUnique({
      where: { tokenHash },
      include: {
        user: { select: { email: true, name: true } },
        tenant: { select: { businessName: true } },
      },
    });

    if (!invite || invite.acceptedAt || invite.expiresAt.getTime() < Date.now()) {
      throw new NotFoundException('Invite link is invalid or has expired.');
    }

    return {
      email: invite.user.email,
      name: invite.user.name,
      businessName: invite.tenant.businessName,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  async acceptInvite(
    input: AcceptInviteInput,
    meta: RequestMeta,
  ): Promise<{ message: string; email: string; totpSecret: string; otpauthUrl: string }> {
    const tokenHash = sha256Hex(input.token);
    const invite = await this.prisma.raw.inviteToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!invite || invite.acceptedAt || invite.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('Invite link is invalid or has expired.');
    }

    const env = getApiEnv();
    const passwordHash = await bcrypt.hash(input.password, 12);
    const totpSecret = generateTotpSecret();
    const encryptedTotp = encryptAes256Gcm(totpSecret, env.ENCRYPTION_MASTER_KEY);
    const otpauthUrl = buildOtpAuthUri({
      secret: totpSecret,
      email: invite.user.email,
      issuer: 'ReplyMate',
    });

    await this.prisma.raw.$transaction([
      this.prisma.raw.user.update({
        where: { id: invite.userId },
        data: {
          passwordHash,
          name: input.name?.trim() || invite.user.name,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          totpEnabled: true,
          totpEncryptedSecret: encryptedTotp.ciphertext,
          totpSecretIv: encryptedTotp.iv,
          totpSecretAuthTag: encryptedTotp.authTag,
        },
      }),
      this.prisma.raw.inviteToken.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date() },
      }),
      this.prisma.raw.auditLog.create({
        data: {
          tenantId: invite.tenantId,
          actorUserId: invite.userId,
          actorRole: invite.user.role,
          action: 'INVITE_ACCEPTED',
          resourceType: 'User',
          resourceId: invite.userId,
          ipAddress: meta.ipAddress ?? null,
        },
      }),
    ]);

    return {
      message: 'Password set! Connect your Authenticator app using the key or QR code below.',
      email: invite.user.email,
      totpSecret,
      otpauthUrl,
    };
  }

  async getMe(user: AuthenticatedUser): Promise<AuthUserDto> {
    return this.buildAuthUserDto(user.id);
  }

  private async issueTokenPair(
    user: { id: string; role: AuthenticatedUser['role']; tenantId: string | null },
    familyId: string,
    meta: RequestMeta,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const env = getApiEnv();

    const accessToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        role: user.role,
        tenantId: user.tenantId,
        type: 'access',
      },
      {
        secret: env.JWT_ACCESS_SECRET,
        expiresIn: env.JWT_ACCESS_EXPIRES_IN,
      },
    );

    const refreshToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        familyId,
        type: 'refresh',
      },
      {
        secret: env.JWT_REFRESH_SECRET,
        expiresIn: `${env.JWT_REFRESH_EXPIRES_DAYS}d`,
      },
    );

    const refreshExpiresAt = new Date(
      Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000,
    );

    await this.prisma.raw.refreshToken.create({
      data: {
        userId: user.id,
        tenantId: user.tenantId,
        tokenHash: sha256Hex(refreshToken),
        familyId,
        expiresAt: refreshExpiresAt,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });

    return { accessToken, refreshToken };
  }

  private async buildAuthUserDto(userId: string): Promise<AuthUserDto> {
    const user = await this.prisma.raw.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        tenant: {
          include: { plan: true },
        },
      },
    });

    if (!user.tenant || !user.tenantId) {
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        status: user.status,
        tenantId: null,
        tenant: null,
      };
    }

    const summary = await this.usageService.getTenantUsageSummary(user.tenantId);

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      status: user.status,
      tenantId: user.tenantId,
      tenant: {
        id: user.tenant.id,
        name: user.tenant.name,
        slug: user.tenant.slug,
        businessName: user.tenant.businessName,
        status: user.tenant.status,
        plan: {
          id: user.tenant.plan.id,
          name: user.tenant.plan.name,
          slug: user.tenant.plan.slug,
        },
        limits: summary.limits,
        usage: summary.usage,
        trialEndsAt: user.tenant.trialEndsAt?.toISOString() ?? null,
        subscriptionStatus: user.tenant.subscriptionStatus,
        canReply: workspaceCanReply(user.tenant),
      },
    };
  }
}
