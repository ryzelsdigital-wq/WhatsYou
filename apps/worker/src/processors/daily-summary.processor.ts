import { Job, Queue, Worker } from '@replymate/database';
import type { ConnectionOptions } from '@replymate/database';
import {
  createRedactedLogger,
  LeadIntelligenceService,
  PlatformLlmKeys,
} from '@replymate/core';
import { getRawPrismaClient, runWithTenantContext } from '@replymate/database';
import {
  dailySummaryJobSchema,
  OutgoingMessageJobPayload,
  QUEUE_NAMES,
} from '@replymate/shared';
import type { WorkerEnv } from '../config/env.schema';

const logger = createRedactedLogger('worker-daily-summary');

function getZonedDateAndTime(now: Date, timeZone: string): { dateKey: string; hhmm: string } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);

    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    return {
      dateKey: `${map.year}-${map.month}-${map.day}`,
      hhmm: `${map.hour}:${map.minute}`,
    };
  } catch {
    return {
      dateKey: now.toISOString().slice(0, 10),
      hhmm: now.toISOString().slice(11, 16),
    };
  }
}

export function createDailySummaryWorker(
  connection: ConnectionOptions,
  env: WorkerEnv,
  outgoingQueue: Queue<OutgoingMessageJobPayload>,
): Worker {
  const rawPrisma = getRawPrismaClient();
  const leadIntel = new LeadIntelligenceService();
  const platformKeys: PlatformLlmKeys = {
    openaiApiKey: env.OPENAI_API_KEY || undefined,
    geminiApiKey: env.GEMINI_API_KEY || undefined,
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    masterKeyHex: env.ENCRYPTION_MASTER_KEY,
  };

  const sendForTenant = async (tenantId: string, dateKey: string) =>
    runWithTenantContext({ tenantId, role: 'SYSTEM_WORKER' }, async () => {
      const [tenant, settings, waSession] = await Promise.all([
        rawPrisma.tenant.findUnique({
          where: { id: tenantId },
          select: { id: true, businessName: true, status: true },
        }),
        rawPrisma.tenantAiSettings.findUnique({ where: { tenantId } }),
        rawPrisma.whatsAppSession.findUnique({
          where: { tenantId },
          select: { status: true },
        }),
      ]);

      if (
        !tenant ||
        tenant.status === 'SUSPENDED' ||
        tenant.status === 'CANCELLED' ||
        !settings?.ownerAlertPhone ||
        waSession?.status !== 'CONNECTED'
      ) {
        return { sent: false, reason: 'missing_phone_or_disconnected' };
      }

      const ownerDigits = settings.ownerAlertPhone.replace(/\D/g, '');
      if (ownerDigits.length < 7) {
        return { sent: false, reason: 'invalid_owner_phone' };
      }

      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [chats, newLeads, converted, handoffs, hotLeadsRaw, topQuestionsRaw, unansweredRaw] =
        await Promise.all([
          rawPrisma.conversation.count({
            where: { tenantId, lastMessageAt: { gte: since } },
          }),
          rawPrisma.lead.count({
            where: { tenantId, createdAt: { gte: since } },
          }),
          rawPrisma.lead.count({
            where: { tenantId, status: 'CONVERTED', updatedAt: { gte: since } },
          }),
          rawPrisma.conversation.count({
            where: { tenantId, handedOffAt: { gte: since } },
          }),
          rawPrisma.lead.findMany({
            where: { tenantId, score: 'HOT' },
            orderBy: { updatedAt: 'desc' },
            take: 5,
            select: { name: true, phoneNumber: true, interest: true },
          }),
          rawPrisma.message.findMany({
            where: { tenantId, direction: 'INBOUND', createdAt: { gte: since } },
            orderBy: { createdAt: 'desc' },
            take: 5,
            select: { content: true },
          }),
          rawPrisma.unansweredQuestion.findMany({
            where: { tenantId, status: 'OPEN' },
            orderBy: { createdAt: 'desc' },
            take: 3,
            select: { questionText: true },
          }),
        ]);

      const summary = await leadIntel.generateDailySummaryText({
        businessName: tenant.businessName,
        stats: {
          dateKey,
          chats,
          newLeads,
          converted,
          handoffs,
          hotLeads: hotLeadsRaw.map((l) => ({
            name: l.name || l.phoneNumber,
            interest: l.interest || 'Interested',
          })),
          topQuestions: topQuestionsRaw.map((m) => m.content.slice(0, 80)),
          unansweredQuestions: unansweredRaw.map((u) => u.questionText.slice(0, 100)),
        },
        settings,
        platformKeys,
      });

      await rawPrisma.$transaction(async (tx) => {
        await tx.tenantAiSettings.update({
          where: { tenantId },
          data: { lastDailySummaryDate: dateKey },
        });

        if (summary.modelUsed) {
          await tx.aiUsageLog.create({
            data: {
              tenantId,
              provider: settings.provider,
              model: summary.modelUsed,
              operation: 'DAILY_SUMMARY',
              tokensInput: summary.tokensInput,
              tokensOutput: summary.tokensOutput,
              costMicros: summary.costMicros,
              usedOwnKey: settings.useOwnApiKey,
            },
          });
        }
      });

      await outgoingQueue.add('wa-outbound', {
        tenantId,
        remoteJid: `${ownerDigits}@s.whatsapp.net`,
        text: summary.summaryText,
        isOwnerSystemAlert: true,
        correlationId: `daily_summary_${tenantId}_${dateKey}`,
      });

      logger.info({ tenantId, dateKey }, 'Queued daily WhatsApp summary for owner');
      return { sent: true };
    });

  const worker = new Worker(
    QUEUE_NAMES.DAILY_SUMMARY,
    async (job: Job) => {
      const payload = dailySummaryJobSchema.parse(job.data ?? {});
      const now = new Date();

      if (payload.tenantId) {
        const settings = await rawPrisma.tenantAiSettings.findUnique({
          where: { tenantId: payload.tenantId },
          select: { timezone: true },
        });
        const zoned = getZonedDateAndTime(now, settings?.timezone ?? 'UTC');
        return sendForTenant(payload.tenantId, payload.dateKey ?? zoned.dateKey);
      }

      const candidates = await rawPrisma.tenantAiSettings.findMany({
        where: {
          dailySummaryEnabled: true,
          ownerAlertPhone: { not: null },
        },
        select: {
          tenantId: true,
          timezone: true,
          dailySummaryTime: true,
          lastDailySummaryDate: true,
        },
      });

      let triggered = 0;
      for (const candidate of candidates) {
        const { dateKey, hhmm } = getZonedDateAndTime(now, candidate.timezone);
        if (candidate.lastDailySummaryDate === dateKey) continue;
        if (hhmm < candidate.dailySummaryTime) continue;

        const res = await sendForTenant(candidate.tenantId, dateKey).catch(() => ({ sent: false }));
        if (res.sent) triggered += 1;
      }

      return { checked: candidates.length, triggered };
    },
    {
      connection,
      concurrency: 2,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, errMessage: err.message }, 'Daily summary job failed');
  });

  return worker;
}
