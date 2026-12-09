import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { generateRandomToken, sha256Hex } from '@replymate/core';
import { requireTenantId } from '@replymate/database';
import type {
  AccountSessionDto,
  ApiTokenDto,
  ApiTokenScope,
  ChangePasswordInput,
  CreateApiTokenInput,
  CreatedApiTokenDto,
  UpdateProfileInput,
  UpdateWorkspaceInput,
  WorkspaceDto,
} from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';

const MAX_TOKENS_PER_WORKSPACE = 20;

/** Tokens start with this so they're easy to recognise (and to find if leaked). */
export const API_TOKEN_PREFIX = 'rzl_';

@Injectable()
export class AccountService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  // ---------- Profile ----------

  async updateProfile(actor: AuthenticatedUser, input: UpdateProfileInput): Promise<{ name: string }> {
    const user = await this.prisma.raw.user.update({ where: { id: actor.id }, data: { name: input.name } });
    return { name: user.name };
  }

  async changePassword(actor: AuthenticatedUser, input: ChangePasswordInput, currentRefreshToken?: string): Promise<{ changed: true }> {
    const user = await this.prisma.raw.user.findUnique({ where: { id: actor.id } });
    if (!user?.passwordHash || !(await bcrypt.compare(input.currentPassword, user.passwordHash))) {
      throw new UnauthorizedException('Your current password is not right.');
    }
    if (input.currentPassword === input.newPassword) {
      throw new BadRequestException('Choose a password you haven’t used here before.');
    }
    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    const keepFamily = await this.currentFamily(currentRefreshToken);
    await this.prisma.raw.$transaction(async (tx) => {
      await tx.user.update({ where: { id: actor.id }, data: { passwordHash } });
      // Sign out everywhere else
      await tx.refreshToken.updateMany({
        where: { userId: actor.id, revokedAt: null, ...(keepFamily ? { NOT: { familyId: keepFamily } } : {}) },
        data: { revokedAt: new Date() },
      });
      await tx.auditLog.create({
        data: { tenantId: actor.tenantId, actorUserId: actor.id, actorRole: actor.role, action: 'PASSWORD_CHANGED', resourceType: 'User', resourceId: actor.id },
      });
    });
    return { changed: true };
  }

  // ---------- Sessions ----------

  private async currentFamily(rawRefreshToken?: string): Promise<string | null> {
    if (!rawRefreshToken) return null;
    const row = await this.prisma.raw.refreshToken.findUnique({ where: { tokenHash: sha256Hex(rawRefreshToken) }, select: { familyId: true } });
    return row?.familyId ?? null;
  }

  async listSessions(actor: AuthenticatedUser, rawRefreshToken?: string): Promise<AccountSessionDto[]> {
    const current = await this.currentFamily(rawRefreshToken);
    const rows = await this.prisma.raw.refreshToken.findMany({
      where: { userId: actor.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    // One row per sign-in (tokens rotate within a family)
    const seen = new Set<string>();
    return rows
      .filter((r) => (seen.has(r.familyId) ? false : (seen.add(r.familyId), true)))
      .map((r) => ({
        id: r.familyId,
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        userAgent: r.userAgent,
        ipAddress: r.ipAddress,
        current: r.familyId === current,
      }));
  }

  async revokeSession(actor: AuthenticatedUser, familyId: string): Promise<{ revoked: true }> {
    await this.prisma.raw.refreshToken.updateMany({ where: { userId: actor.id, familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    return { revoked: true };
  }

  async revokeOtherSessions(actor: AuthenticatedUser, rawRefreshToken?: string): Promise<{ revoked: number }> {
    const keep = await this.currentFamily(rawRefreshToken);
    const res = await this.prisma.raw.refreshToken.updateMany({
      where: { userId: actor.id, revokedAt: null, ...(keep ? { NOT: { familyId: keep } } : {}) },
      data: { revokedAt: new Date() },
    });
    return { revoked: res.count };
  }

  // ---------- Workspace ----------

  async getWorkspace(actor: AuthenticatedUser): Promise<WorkspaceDto> {
    const tenantId = requireTenantId();
    const t = await this.prisma.raw.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    return {
      id: t.id,
      businessName: t.businessName,
      timezone: t.timezone,
      defaultLanguage: t.defaultLanguage,
      status: t.status,
      createdAt: t.createdAt.toISOString(),
      myRole: actor.role === 'CLIENT_AGENT' ? 'CLIENT_AGENT' : 'CLIENT_OWNER',
    };
  }

  async updateWorkspace(actor: AuthenticatedUser, input: UpdateWorkspaceInput): Promise<WorkspaceDto> {
    const tenantId = requireTenantId();
    try {
      new Intl.DateTimeFormat('en', { timeZone: input.timezone });
    } catch {
      throw new BadRequestException('Choose a valid time zone.');
    }
    await this.prisma.raw.$transaction([
      this.prisma.raw.tenant.update({
        where: { id: tenantId },
        data: { businessName: input.businessName, name: input.businessName, timezone: input.timezone, defaultLanguage: input.defaultLanguage },
      }),
      this.prisma.raw.auditLog.create({
        data: { tenantId, actorUserId: actor.id, actorRole: actor.role, action: 'WORKSPACE_UPDATED', resourceType: 'Tenant', resourceId: tenantId },
      }),
    ]);
    return this.getWorkspace(actor);
  }

  // ---------- API tokens ----------

  async listTokens(): Promise<ApiTokenDto[]> {
    const rows = await this.prisma.scoped.apiToken.findMany({
      where: { revokedAt: null },
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { name: true } } },
    });
    return rows.map(toTokenDto);
  }

  async createToken(actor: AuthenticatedUser, input: CreateApiTokenInput): Promise<CreatedApiTokenDto> {
    const tenantId = requireTenantId();
    const count = await this.prisma.scoped.apiToken.count({ where: { revokedAt: null } });
    if (count >= MAX_TOKENS_PER_WORKSPACE) throw new ForbiddenException(`You can have up to ${MAX_TOKENS_PER_WORKSPACE} tokens. Revoke one first.`);
    const scopes: ApiTokenScope[] = input.access === 'full' ? ['read', 'write'] : ['read'];
    if (input.chats) scopes.push('chats');
    const raw = `${API_TOKEN_PREFIX}${generateRandomToken(32)}`;
    const row = await this.prisma.scoped.apiToken.create({
      data: {
        tenantId,
        userId: actor.id,
        name: input.name,
        tokenHash: sha256Hex(raw),
        prefix: raw.slice(0, 12),
        scopes,
        expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : null,
      },
      include: { user: { select: { name: true } } },
    });
    await this.prisma.raw.auditLog.create({
      data: { tenantId, actorUserId: actor.id, actorRole: actor.role, action: 'API_TOKEN_CREATED', resourceType: 'ApiToken', resourceId: row.id },
    });
    return { token: raw, item: toTokenDto(row), mcpUrl: `${getApiEnv().APP_URL.replace(/\/$/, '')}/api/v1/mcp` };
  }

  async revokeToken(actor: AuthenticatedUser, id: string): Promise<{ revoked: true }> {
    const tenantId = requireTenantId();
    const row = await this.prisma.scoped.apiToken.findFirst({ where: { id, revokedAt: null } });
    if (!row) throw new NotFoundException('Token not found.');
    await this.prisma.scoped.apiToken.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.prisma.raw.auditLog.create({
      data: { tenantId, actorUserId: actor.id, actorRole: actor.role, action: 'API_TOKEN_REVOKED', resourceType: 'ApiToken', resourceId: id },
    });
    return { revoked: true };
  }
}

function toTokenDto(r: {
  id: string;
  name: string;
  prefix: string;
  scopes: unknown;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  user: { name: string };
}): ApiTokenDto {
  const scopes = Array.isArray(r.scopes) ? (r.scopes.filter((s) => s === 'read' || s === 'write' || s === 'chats') as ApiTokenScope[]) : [];
  return {
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    scopes,
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
    expiresAt: r.expiresAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.user.name,
  };
}
