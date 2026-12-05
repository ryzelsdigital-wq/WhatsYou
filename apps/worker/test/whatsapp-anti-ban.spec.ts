import { describe, expect, it, vi } from 'vitest';
import { outgoingMessageJobSchema } from '@replymate/shared';
import {
  AntiBanViolationError,
  enforceAntiBanAndConsumeDailyQuota,
} from '../src/processors/outgoing-messages.processor';
import {
  isIgnoredRemoteJid,
  normalizeBaileysMessage,
} from '../src/whatsapp/inbound-normalizer';
import {
  computeExponentialBackoffMs,
  computeHumanTypingDelayMs,
} from '../src/whatsapp/whatsapp-session.manager';

describe('WhatsApp Inbound Normalizer & Anti-Ban Guards', () => {
  it('ignores groups, status broadcasts, newsletters, and own messages', () => {
    expect(isIgnoredRemoteJid('status@broadcast')).toBe(true);
    expect(isIgnoredRemoteJid('120363012345@g.us')).toBe(true);
    expect(isIgnoredRemoteJid('120363012345@newsletter')).toBe(true);
    expect(isIgnoredRemoteJid('923001234567@s.whatsapp.net')).toBe(false);

    expect(
      normalizeBaileysMessage({
        key: { id: 'm1', fromMe: true, remoteJid: '923001234567@s.whatsapp.net' },
        message: { conversation: 'Own echo' },
      } as never),
    ).toBeNull();
  });

  it('normalizes text, image captions, and voice notes cleanly', () => {
    const textMsg = normalizeBaileysMessage({
      key: { id: 'm2', fromMe: false, remoteJid: '923001234567@s.whatsapp.net' },
      pushName: 'Bilal',
      message: { conversation: '  Price please?  ' },
    } as never);
    expect(textMsg).toMatchObject({
      whatsappMessageId: 'm2',
      phoneNumber: '923001234567',
      messageType: 'TEXT',
      text: 'Price please?',
      needsMediaDownload: false,
    });

    const imageMsg = normalizeBaileysMessage({
      key: { id: 'm3', fromMe: false, remoteJid: '923001234567@s.whatsapp.net' },
      message: { imageMessage: { caption: 'Do you have this?', mimetype: 'image/png' } },
    } as never);
    expect(imageMsg).toMatchObject({
      messageType: 'IMAGE',
      text: 'Do you have this?',
      mimeType: 'image/png',
      needsMediaDownload: true,
    });

    const voiceMsg = normalizeBaileysMessage({
      key: { id: 'm4', fromMe: false, remoteJid: '923001234567@s.whatsapp.net' },
      message: { audioMessage: { ptt: true, mimetype: 'audio/ogg; codecs=opus' } },
    } as never);
    expect(voiceMsg).toMatchObject({
      messageType: 'AUDIO',
      text: '',
      needsMediaDownload: true,
    });
  });

  it('rejects group/broadcast targets and extra bulk fields in outgoing schema', () => {
    expect(() =>
      outgoingMessageJobSchema.parse({
        tenantId: 't1',
        remoteJid: '12345@g.us',
        text: 'Hello',
      }),
    ).toThrow();

    expect(() =>
      outgoingMessageJobSchema.parse({
        tenantId: 't1',
        remoteJid: '923001234567@s.whatsapp.net',
        text: 'Hello',
        recipients: ['923001111111@s.whatsapp.net'],
      }),
    ).toThrow();
  });

  it('blocks outbound messages to contacts who did not message first and enforces daily send cap', async () => {
    const prismaMock = {
      whatsAppContact: {
        findUnique: vi.fn(async ({ where }: { where: { tenantId_remoteJid: { remoteJid: string } } }) =>
          where.tenantId_remoteJid.remoteJid === '923001111111@s.whatsapp.net'
            ? { id: 'c1', firstInboundAt: new Date() }
            : null,
        ),
      },
      whatsAppSession: {
        findUnique: vi.fn(async () => ({ status: 'CONNECTED', phoneNumber: '923009998888' })),
      },
      tenant: {
        findUniqueOrThrow: vi.fn(async () => ({
          id: 't1',
          overrideDailySendCapPerNumber: 1,
          plan: { dailySendCapPerNumber: 250 },
        })),
      },
      notification: {
        create: vi.fn(async () => ({})),
      },
      $transaction: vi.fn(),
    };

    let sentCount = 0;
    prismaMock.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<boolean>) =>
      cb({
        whatsAppDailyQuota: {
          upsert: vi.fn(async () => ({})),
          updateMany: vi.fn(async ({ where }: { where: { sentCount: { lt: number } } }) => {
            if (sentCount < where.sentCount.lt) {
              sentCount += 1;
              return { count: 1 };
            }
            return { count: 0 };
          }),
        },
      }),
    );

    const redisMock = {
      set: vi.fn(async () => 'OK'),
      incr: vi.fn(async () => 1),
      expire: vi.fn(async () => 1),
      pttl: vi.fn(async () => -1),
    };

    // Cold contact blocked
    await expect(
      enforceAntiBanAndConsumeDailyQuota({
        prisma: prismaMock as never,
        redis: redisMock as never,
        payload: {
          tenantId: 't1',
          remoteJid: '923002222222@s.whatsapp.net',
          text: 'Unsolicited promo',
          isOwnerSystemAlert: false,
        },
      }),
    ).rejects.toThrow(AntiBanViolationError);

    // First reply to inbound contact succeeds (1/1)
    const first = await enforceAntiBanAndConsumeDailyQuota({
      prisma: prismaMock as never,
      redis: redisMock as never,
      payload: {
        tenantId: 't1',
        remoteJid: '923001111111@s.whatsapp.net',
        text: 'Hi! Here are our prices.',
        isOwnerSystemAlert: false,
      },
    });
    expect(first).toEqual({ allowed: true });

    // Second send hits daily cap (1/1) -> blocked + notification
    await expect(
      enforceAntiBanAndConsumeDailyQuota({
        prisma: prismaMock as never,
        redis: redisMock as never,
        payload: {
          tenantId: 't1',
          remoteJid: '923001111111@s.whatsapp.net',
          text: 'Follow up',
          isOwnerSystemAlert: false,
        },
      }),
    ).rejects.toThrow(AntiBanViolationError);
    expect(prismaMock.notification.create).toHaveBeenCalledTimes(1);
  });

  it('bounds human typing delay between 1.5s and 6s and grows backoff exponentially', () => {
    expect(computeHumanTypingDelayMs('Hi', () => 0.5)).toBeGreaterThanOrEqual(1500);
    expect(computeHumanTypingDelayMs('x'.repeat(500), () => 0.99)).toBeLessThanOrEqual(6000);
    expect(computeExponentialBackoffMs(0, () => 0)).toBe(2000);
    expect(computeExponentialBackoffMs(2, () => 0)).toBe(8000);
    expect(computeExponentialBackoffMs(20, () => 0)).toBe(300_000);
  });
});
