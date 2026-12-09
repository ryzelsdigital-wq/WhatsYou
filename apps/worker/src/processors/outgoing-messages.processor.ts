import { DelayedError, Job, UnrecoverableError, Worker } from '@replymate/database';
import type { ConnectionOptions } from '@replymate/database';
import { MemoryRedis as Redis } from '@replymate/database';
import { createRedactedLogger } from '@replymate/core';
import { getRawPrismaClient, PrismaClient, runWithTenantContext } from '@replymate/database';
import {
  OutgoingMessageJobPayload,
  outgoingMessageJobSchema,
  QUEUE_NAMES,
} from '@replymate/shared';
import type { WhatsAppSessionManager } from '../whatsapp/whatsapp-session.manager';

const logger = createRedactedLogger('worker-wa-outbound');

const PER_TENANT_MIN_SPACING_MS = 2000;
const PER_TENANT_WINDOW_SECONDS = 60;
const PER_TENANT_MAX_PER_MINUTE = 20;

export class AntiBanViolationError extends UnrecoverableError {
  constructor(message: string) {
    super(message);
    this.name = 'AntiBanViolationError';
  }
}

export function getUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Enforces anti-ban safeguards:
 * 1. Recipient must have initiated inbound contact (unless verified owner system alert).
 * 2. Per-tenant Redis sliding rate limit + spacing.
 * 3. Atomic daily outbound send cap per WhatsApp number.
 */
export async function enforceAntiBanAndConsumeDailyQuota(params: {
  prisma: PrismaClient;
  redis: Redis;
  payload: OutgoingMessageJobPayload;
}): Promise<{ allowed: true } | { rateLimitedDelayMs: number }> {
  const { prisma, redis, payload } = params;
  const { tenantId, remoteJid, isOwnerSystemAlert } = payload;

  if (!isOwnerSystemAlert) {
    const contact = await prisma.whatsAppContact.findUnique({
      where: {
        tenantId_remoteJid: { tenantId, remoteJid },
      },
      select: { id: true, firstInboundAt: true },
    });

    if (!contact) {
      throw new AntiBanViolationError(
        'Anti-ban guard blocked send: recipient has not initiated inbound contact first.',
      );
    }
  }

  // Per-tenant minimum spacing + per-minute rate cap in Redis
  const spacingKey = `wa:spacing:${tenantId}`;
  const spacingOk = await redis.set(spacingKey, '1', 'PX', PER_TENANT_MIN_SPACING_MS, 'NX');
  if (spacingOk !== 'OK') {
    const pttl = await redis.pttl(spacingKey);
    return { rateLimitedDelayMs: Math.max(500, pttl > 0 ? pttl : PER_TENANT_MIN_SPACING_MS) };
  }

  const windowKey = `wa:rpm:${tenantId}:${Math.floor(Date.now() / (PER_TENANT_WINDOW_SECONDS * 1000))}`;
  const countInWindow = await redis.incr(windowKey);
  if (countInWindow === 1) {
    await redis.expire(windowKey, PER_TENANT_WINDOW_SECONDS + 5);
  }
  if (countInWindow > PER_TENANT_MAX_PER_MINUTE) {
    return { rateLimitedDelayMs: 15_000 };
  }

  // Daily send cap per connected WhatsApp number
  const session = await prisma.whatsAppSession.findUnique({
    where: { tenantId },
    select: { status: true, phoneNumber: true },
  });
  if (!session || session.status !== 'CONNECTED' || !session.phoneNumber) {
    throw new Error(`WhatsApp session is not CONNECTED for tenant ${tenantId}.`);
  }

  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    include: { plan: true },
  });
  const dailyCap = tenant.overrideDailySendCapPerNumber ?? tenant.plan.dailySendCapPerNumber;
  const dateKey = getUtcDateKey();
  const phoneNumber = session.phoneNumber;

  const consumed = await prisma.$transaction(async (tx) => {
    await tx.whatsAppDailyQuota.upsert({
      where: {
        tenantId_phoneNumber_dateKey: { tenantId, phoneNumber, dateKey },
      },
      create: { tenantId, phoneNumber, dateKey, sentCount: 0 },
      update: {},
    });

    const updated = await tx.whatsAppDailyQuota.updateMany({
      where: {
        tenantId,
        phoneNumber,
        dateKey,
        sentCount: { lt: dailyCap },
      },
      data: {
        sentCount: { increment: 1 },
      },
    });

    return updated.count === 1;
  });

  if (!consumed) {
    await prisma.notification.create({
      data: {
        tenantId,
        type: 'DAILY_SEND_CAP_REACHED',
        title: 'Daily WhatsApp anti-ban send cap reached',
        body: `Number ${phoneNumber} reached its daily send cap (${dailyCap}) on ${dateKey} to protect your WhatsApp account.`,
        metadata: { phoneNumber, dateKey, dailyCap },
      },
    });
    throw new AntiBanViolationError(
      `Daily anti-ban send cap (${dailyCap}) reached for number ${phoneNumber}.`,
    );
  }

  return { allowed: true };
}

export function createOutgoingMessagesWorker(
  connection: ConnectionOptions,
  redis: Redis,
  sessionManager: WhatsAppSessionManager,
): Worker {
  const rawPrisma = getRawPrismaClient();

  const publishInboxDelivery = async (tenantId: string, conversationId?: string) => {
    if (!conversationId) return;
    await redis
      .publish(
        `inbox:events:${tenantId}`,
        JSON.stringify({
          type: 'delivery',
          tenantId,
          conversationId,
          timestamp: new Date().toISOString(),
        }),
      )
      .catch(() => {});
  };

  const worker = new Worker(
    QUEUE_NAMES.OUTGOING_MESSAGES,
    async (job: Job, token?: string) => {
      const payload = outgoingMessageJobSchema.parse(job.data);

      return runWithTenantContext({ tenantId: payload.tenantId, role: 'SYSTEM_WORKER' }, async () => {
        const guardResult = await enforceAntiBanAndConsumeDailyQuota({
          prisma: rawPrisma,
          redis,
          payload,
        });

        if ('rateLimitedDelayMs' in guardResult) {
          await job.moveToDelayed(Date.now() + guardResult.rateLimitedDelayMs, token);
          throw new DelayedError();
        }

        const markAlert = async (alertStatus: 'SENT') => {
          if (!payload.handoffLogId) return;
          await rawPrisma.handoffLog
            .updateMany({ where: { id: payload.handoffLogId, tenantId: payload.tenantId }, data: { alertStatus } })
            .catch(() => {});
        };

        const localSock = sessionManager.getActiveSocket(payload.tenantId);
        if (localSock) {
          const sent = await sessionManager.sendTextMessage(
            payload.tenantId,
            payload.remoteJid,
            payload.text,
            payload.media,
          );
          if (payload.messageId) {
            await rawPrisma.message
              .updateMany({
                where: { id: payload.messageId, tenantId: payload.tenantId },
                data: {
                  status: 'SENT',
                  sentAt: new Date(),
                  ...(sent.messageId ? { whatsappMessageId: sent.messageId } : {}),
                },
              })
              .catch(() => {});
            await publishInboxDelivery(payload.tenantId, payload.conversationId);
          }
          await markAlert('SENT');
          logger.info(
            {
              tenantId: payload.tenantId,
              whatsappMessageId: sent.messageId,
            },
            'Sent outbound WhatsApp message',
          );
          return sent;
        }

        const ownerWorker = await sessionManager.getLeaseOwner(payload.tenantId);
        if (ownerWorker && ownerWorker !== sessionManager.workerId) {
          await sessionManager.forwardShardCommand(ownerWorker, {
            action: 'SEND',
            tenantId: payload.tenantId,
            remoteJid: payload.remoteJid,
            text: payload.text,
            media: payload.media,
          });
          if (payload.messageId) {
            await rawPrisma.message
              .updateMany({
                where: { id: payload.messageId, tenantId: payload.tenantId },
                data: { status: 'SENT', sentAt: new Date() },
              })
              .catch(() => {});
            await publishInboxDelivery(payload.tenantId, payload.conversationId);
          }
          await markAlert('SENT');
          return { forwardedToWorker: ownerWorker };
        }

        throw new Error(`No active WhatsApp socket available for tenant ${payload.tenantId}`);
      });
    },
    {
      connection,
      concurrency: 5,
    },
  );

  worker.on('failed', (job, err) => {
    const parsed = outgoingMessageJobSchema.safeParse(job?.data);
    if (parsed.success && parsed.data.handoffLogId && !(err instanceof DelayedError)) {
      const finalTry = err instanceof AntiBanViolationError || (job?.attemptsMade ?? 0) >= (job?.opts?.attempts ?? 1);
      if (finalTry) {
        void rawPrisma.handoffLog
          .updateMany({
            where: { id: parsed.data.handoffLogId, tenantId: parsed.data.tenantId },
            data: { alertStatus: 'FAILED', alertNote: err.message.slice(0, 300) },
          })
          .catch(() => {});
      }
    }
    if (parsed.success && parsed.data.messageId) {
      const isFinalAttempt =
        err instanceof AntiBanViolationError ||
        (job?.attemptsMade ?? 0) >= (job?.opts?.attempts ?? 1);
      if (isFinalAttempt) {
        void rawPrisma.message
          .updateMany({
            where: { id: parsed.data.messageId, tenantId: parsed.data.tenantId },
            data: {
              status: 'FAILED',
              errorMessage: err.message.slice(0, 300),
            },
          })
          .then(() => publishInboxDelivery(parsed.data.tenantId, parsed.data.conversationId))
          .catch(() => {});
      }
    }
    logger.error(
      {
        jobId: job?.id,
        errName: err.name,
        errMessage: err.message,
      },
      'Outbound WhatsApp message job failed',
    );
  });

  return worker;
}
