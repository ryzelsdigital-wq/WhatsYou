import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { runWithTenantContext } from '@replymate/database';
import { WhatsAppService } from '../src/modules/whatsapp/whatsapp.service';

describe('WhatsAppService API Anti-Ban & Session Controls', () => {
  const actor = {
    id: 'owner-1',
    email: 'owner@test.com',
    name: 'Owner',
    role: 'CLIENT_OWNER' as const,
    tenantId: 'tenant-A',
  };

  it('rejects outbound sends when disconnected or targeting a cold contact, and queues valid replies', async () => {
    let sessionStatus: 'DISCONNECTED' | 'CONNECTED' = 'DISCONNECTED';
    let quotaCount = 0;

    const prismaMock = {
      scoped: {
        whatsAppSession: {
          findUnique: vi.fn(async () => ({
            status: sessionStatus,
            phoneNumber: sessionStatus === 'CONNECTED' ? '923001112233' : null,
          })),
        },
        whatsAppContact: {
          findUnique: vi.fn(async ({ where }: { where: { tenantId_remoteJid: { remoteJid: string } } }) =>
            where.tenantId_remoteJid.remoteJid === '923004445566@s.whatsapp.net'
              ? { id: 'c-1' }
              : null,
          ),
        },
        whatsAppDailyQuota: {
          findUnique: vi.fn(async () => ({ sentCount: quotaCount })),
        },
      },
    };

    const queuesMock = {
      enqueueOutgoingMessage: vi.fn(async () => undefined),
    };
    const usageMock = {
      getTenantUsageSummary: vi.fn(async () => ({
        limits: {
          monthlyReplies: 1000,
          maxDocuments: 15,
          maxNumbers: 1,
          dailySendCapPerNumber: 5,
        },
        usage: {
          periodKey: '2026-12',
          aiRepliesUsed: 0,
          documentsCount: 0,
          numbersCount: 1,
          limitReachedNotifiedAt: null,
        },
      })),
    };

    const service = new WhatsAppService(prismaMock as never, queuesMock as never, usageMock as never);

    await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, async () => {
      // Disconnected
      await expect(
        service.sendReply(actor, { remoteJid: '923004445566@s.whatsapp.net', text: 'Hi' }),
      ).rejects.toThrow(BadRequestException);

      sessionStatus = 'CONNECTED';

      // Cold contact
      await expect(
        service.sendReply(actor, { remoteJid: '923009999999@s.whatsapp.net', text: 'Cold hi' }),
      ).rejects.toThrow(ForbiddenException);

      // Valid inbound contact
      const queued = await service.sendReply(actor, {
        remoteJid: '923004445566@s.whatsapp.net',
        text: 'Hello! Yes, it is in stock.',
      });
      expect(queued).toEqual({ queued: true });
      expect(queuesMock.enqueueOutgoingMessage).toHaveBeenCalledTimes(1);

      // Daily cap reached
      quotaCount = 5;
      await expect(
        service.sendReply(actor, { remoteJid: '923004445566@s.whatsapp.net', text: 'Over cap' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  it('masks expired QR_PENDING sessions as DISCONNECTED so stale QR codes are never served', async () => {
    const prismaMock = {
      scoped: {
        whatsAppSession: {
          findUnique: vi.fn(async () => ({
            status: 'QR_PENDING',
            phoneNumber: null,
            jid: null,
            pushName: null,
            qrCode: 'expired-qr-payload',
            qrExpiresAt: new Date(Date.now() - 60_000),
            lastConnectedAt: null,
            lastDisconnectedAt: null,
            disconnectReason: null,
          })),
        },
        whatsAppContact: {
          findMany: vi.fn(async () => []),
        },
        whatsAppDailyQuota: {
          findUnique: vi.fn(async () => null),
        },
      },
    };
    const usageMock = {
      getTenantUsageSummary: vi.fn(async () => ({
        limits: { dailySendCapPerNumber: 100 },
      })),
    };

    const service = new WhatsAppService(prismaMock as never, {} as never, usageMock as never);
    const status = await runWithTenantContext({ tenantId: 'tenant-A', role: 'CLIENT_OWNER' }, () =>
      service.getSessionStatus(),
    );

    expect(status.status).toBe('DISCONNECTED');
    expect(status.qrCode).toBeNull();
    expect(status.qrExpiresAt).toBeNull();
    expect(status.disconnectReason).toBe('qr_expired');
  });
});
