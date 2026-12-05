import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  buildGoogleOAuthConsentUrl,
  decryptAes256Gcm,
  encryptAes256Gcm,
  exchangeGoogleAuthCode,
} from '@replymate/core';
import { requireTenantId, runWithTenantContext } from '@replymate/database';
import type { GoogleSheetIntegrationDto, UpdateSheetsConfigInput } from '@replymate/shared';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { getApiEnv } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.module';
import { QueuesService } from '../../queues/queues.module';

@Injectable()
export class SheetsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueuesService) private readonly queues: QueuesService,
  ) {}

  private async assertSheetsAllowed(tenantId: string): Promise<void> {
    const tenant = await this.prisma.raw.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      include: { plan: { select: { allowGoogleSheets: true } } },
    });
    if (!tenant.plan.allowGoogleSheets) {
      throw new ForbiddenException('Your current plan does not include Google Sheets sync.');
    }
  }

  async getConfig(): Promise<GoogleSheetIntegrationDto> {
    const tenantId = requireTenantId();
    const row = await this.prisma.scoped.googleSheetIntegration.upsert({
      where: { tenantId },
      create: { tenantId },
      update: {},
    });

    return {
      connected: Boolean(row.encryptedRefreshToken),
      isEnabled: row.isEnabled,
      googleEmail: row.googleEmail,
      spreadsheetId: row.spreadsheetId,
      spreadsheetTitle: row.spreadsheetTitle,
      sheetTabName: row.sheetTabName,
      lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
      lastSyncStatus: row.lastSyncStatus,
      lastSyncError: row.lastSyncError,
    };
  }

  async updateConfig(
    actor: AuthenticatedUser,
    input: UpdateSheetsConfigInput,
  ): Promise<GoogleSheetIntegrationDto> {
    const tenantId = requireTenantId();
    await this.assertSheetsAllowed(tenantId);

    await this.prisma.scoped.googleSheetIntegration.upsert({
      where: { tenantId },
      create: { tenantId, ...input },
      update: input,
    });

    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'GOOGLE_SHEETS_CONFIG_UPDATED',
        resourceType: 'GoogleSheetIntegration',
      },
    });

    return this.getConfig();
  }

  async getOAuthUrl(actor: AuthenticatedUser): Promise<{ url: string }> {
    const tenantId = requireTenantId();
    await this.assertSheetsAllowed(tenantId);
    const env = getApiEnv();
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      throw new BadRequestException(
        'Google OAuth is not configured on this server (missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).',
      );
    }

    const redirectUri =
      env.GOOGLE_REDIRECT_URI || `http://localhost:${env.API_PORT}/api/v1/sheets/oauth/callback`;
    const sealed = encryptAes256Gcm(
      JSON.stringify({
        tenantId,
        userId: actor.id,
        exp: Date.now() + 10 * 60 * 1000,
      }),
      env.ENCRYPTION_MASTER_KEY,
    );
    const state = Buffer.from(JSON.stringify(sealed)).toString('base64url');
    return {
      url: buildGoogleOAuthConsentUrl({
        clientId: env.GOOGLE_CLIENT_ID,
        redirectUri,
        state,
      }),
    };
  }

  async handleOAuthCallback(code: string, state: string): Promise<string> {
    const env = getApiEnv();
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      throw new BadRequestException('Google OAuth is not configured.');
    }

    let parsedState: { tenantId: string; userId: string; exp: number };
    try {
      const sealed = JSON.parse(Buffer.from(state, 'base64url').toString('utf8')) as {
        ciphertext: string;
        iv: string;
        authTag: string;
      };
      const raw = decryptAes256Gcm(sealed, env.ENCRYPTION_MASTER_KEY);
      parsedState = JSON.parse(raw) as { tenantId: string; userId: string; exp: number };
    } catch {
      throw new BadRequestException('Invalid OAuth state parameter.');
    }

    if (!parsedState.tenantId || Date.now() > parsedState.exp) {
      throw new BadRequestException('Google OAuth session expired. Please try connecting again.');
    }

    const redirectUri =
      env.GOOGLE_REDIRECT_URI || `http://localhost:${env.API_PORT}/api/v1/sheets/oauth/callback`;
    const tokens = await exchangeGoogleAuthCode({
      code,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri,
    });

    const encrypted = encryptAes256Gcm(tokens.refreshToken, env.ENCRYPTION_MASTER_KEY);

    await runWithTenantContext(
      { tenantId: parsedState.tenantId, userId: parsedState.userId, role: 'CLIENT_OWNER' },
      async () => {
        await this.prisma.scoped.googleSheetIntegration.upsert({
          where: { tenantId: parsedState.tenantId },
          create: {
            tenantId: parsedState.tenantId,
            googleEmail: tokens.email,
            encryptedRefreshToken: encrypted.ciphertext,
            tokenIv: encrypted.iv,
            tokenAuthTag: encrypted.authTag,
            lastSyncError: null,
          },
          update: {
            googleEmail: tokens.email,
            encryptedRefreshToken: encrypted.ciphertext,
            tokenIv: encrypted.iv,
            tokenAuthTag: encrypted.authTag,
            lastSyncError: null,
          },
        });
      },
    );

    return `${env.APP_URL}/dashboard/leads?sheets=connected`;
  }

  async triggerSync(): Promise<{ queued: true }> {
    const tenantId = requireTenantId();
    const cfg = await this.getConfig();
    if (!cfg.connected || !cfg.spreadsheetId) {
      throw new BadRequestException(
        'Connect Google account and set a Spreadsheet ID before syncing.',
      );
    }

    await this.prisma.scoped.googleSheetIntegration.update({
      where: { tenantId },
      data: { isEnabled: true },
    });

    await this.queues.enqueueSheetsSync({ tenantId, fullSync: true });
    return { queued: true };
  }

  async disconnect(actor: AuthenticatedUser): Promise<GoogleSheetIntegrationDto> {
    const tenantId = requireTenantId();
    await this.prisma.scoped.googleSheetIntegration.upsert({
      where: { tenantId },
      create: { tenantId, isEnabled: false },
      update: {
        isEnabled: false,
        googleEmail: null,
        encryptedRefreshToken: null,
        tokenIv: null,
        tokenAuthTag: null,
        lastSyncStatus: 'IDLE',
        lastSyncError: null,
      },
    });

    await this.prisma.scoped.auditLog.create({
      data: {
        tenantId,
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'GOOGLE_SHEETS_DISCONNECTED',
        resourceType: 'GoogleSheetIntegration',
      },
    });

    return this.getConfig();
  }
}
