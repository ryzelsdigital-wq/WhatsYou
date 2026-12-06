import { Job, Queue, Worker } from '@replymate/database';
import type { ConnectionOptions } from '@replymate/database';
import {
  createRedactedLogger,
  LeadIntelligenceService,
  PlatformLlmKeys,
} from '@replymate/core';
import { getRawPrismaClient, PrismaClient, runWithTenantContext } from '@replymate/database';
import {
  leadExtractionJobSchema,
  LeadExtractionJobPayload,
  QUEUE_NAMES,
  SheetsSyncJobPayload,
} from '@replymate/shared';
import type { WorkerEnv } from '../config/env.schema';

const logger = createRedactedLogger('worker-lead-extraction');

function getPeriodKey(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function processLeadExtractionJob(
  deps: {
    prisma: PrismaClient;
    leadIntel: LeadIntelligenceService;
    sheetsSyncQueue: Pick<Queue<SheetsSyncJobPayload>, 'add'>;
    platformKeys: PlatformLlmKeys;
  },
  payload: LeadExtractionJobPayload,
): Promise<{ updated: boolean; status?: string; score?: string }> {
  const { prisma, leadIntel, platformKeys } = deps;
  const { tenantId, conversationId, leadId } = payload;

  return runWithTenantContext({ tenantId, role: 'SYSTEM_WORKER' }, async () => {
    const [tenant, settings, lead, messages, sheetIntegration] = await Promise.all([
      prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { id: true, businessName: true },
      }),
      prisma.tenantAiSettings.upsert({
        where: { tenantId },
        create: { tenantId },
        update: {},
      }),
      prisma.lead.findFirst({
        where: { id: leadId, tenantId },
      }),
      prisma.message.findMany({
        where: { tenantId, conversationId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { direction: true, senderType: true, content: true },
      }),
      prisma.googleSheetIntegration.findUnique({
        where: { tenantId },
        select: { isEnabled: true, encryptedRefreshToken: true, spreadsheetId: true },
      }),
    ]);

    if (!tenant || !lead || messages.length === 0) {
      return { updated: false };
    }

    const transcript = messages
      .reverse()
      .map((m) => `${m.direction === 'INBOUND' ? 'Customer' : 'Agent'}: ${m.content}`)
      .join('\n');

    const extracted = await leadIntel.extractLeadFromConversation({
      businessName: tenant.businessName,
      existingLead: {
        name: lead.name,
        city: lead.city,
        interest: lead.interest,
        budget: lead.budget,
        quantity: lead.quantity,
        preferredTime: lead.preferredTime,
        status: lead.status,
        score: lead.score,
        nextFollowUpAt: lead.nextFollowUpAt,
        summary: lead.summary,
      },
      conversationTranscript: transcript,
      settings,
      platformKeys,
    });

    const periodKey = getPeriodKey();
    await prisma.$transaction(async (tx) => {
      await tx.lead.update({
        where: { id: lead.id },
        data: {
          // A name saved in the owner's contacts always wins over a guessed name
          name: lead.contactName ? lead.name : extracted.merged.name,
          city: extracted.merged.city,
          interest: extracted.merged.interest,
          budget: extracted.merged.budget,
          quantity: extracted.merged.quantity,
          preferredTime: extracted.merged.preferredTime,
          status: extracted.merged.status,
          score: extracted.merged.score,
          nextFollowUpAt: extracted.merged.nextFollowUpAt,
          summary: extracted.merged.summary,
          sheetSyncPending: true,
        },
      });

      if (lead.status !== extracted.merged.status || lead.score !== extracted.merged.score) {
        await tx.leadActivity.create({
          data: {
            tenantId,
            leadId: lead.id,
            type: 'AI_EXTRACTED',
            metadata: {
              previousStatus: lead.status,
              newStatus: extracted.merged.status,
              previousScore: lead.score,
              newScore: extracted.merged.score,
            },
          },
        });
      }

      await tx.aiUsageLog.create({
        data: {
          tenantId,
          conversationId,
          provider: settings.provider,
          model: extracted.modelUsed,
          operation: 'LEAD_EXTRACT',
          tokensInput: extracted.tokensInput,
          tokensOutput: extracted.tokensOutput,
          costMicros: extracted.costMicros,
          usedOwnKey: settings.useOwnApiKey,
        },
      });

      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: {
          tenantId,
          periodKey,
          tokensInput: extracted.tokensInput,
          tokensOutput: extracted.tokensOutput,
          estimatedCostMicros: extracted.costMicros,
        },
        update: {
          tokensInput: { increment: extracted.tokensInput },
          tokensOutput: { increment: extracted.tokensOutput },
          estimatedCostMicros: { increment: extracted.costMicros },
        },
      });
    });

    if (
      sheetIntegration?.isEnabled &&
      sheetIntegration.encryptedRefreshToken &&
      sheetIntegration.spreadsheetId
    ) {
      await deps.sheetsSyncQueue
        .add(
          'sync-lead',
          { tenantId, leadId: lead.id, fullSync: false },
          {
            jobId: `sheet_${tenantId}_${lead.id}_${Date.now()}`,
            removeOnComplete: 300,
            removeOnFail: 300,
          },
        )
        .catch(() => {});
    }

    logger.info(
      {
        tenantId,
        leadId: lead.id,
        status: extracted.merged.status,
        score: extracted.merged.score,
      },
      'Extracted and merged sales lead fields',
    );

    return {
      updated: true,
      status: extracted.merged.status,
      score: extracted.merged.score,
    };
  });
}

export function createLeadExtractionWorker(
  connection: ConnectionOptions,
  env: WorkerEnv,
  sheetsSyncQueue: Queue<SheetsSyncJobPayload>,
): Worker {
  const rawPrisma = getRawPrismaClient();
  const leadIntel = new LeadIntelligenceService();
  const platformKeys: PlatformLlmKeys = {
    openaiApiKey: env.OPENAI_API_KEY || undefined,
    geminiApiKey: env.GEMINI_API_KEY || undefined,
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    masterKeyHex: env.ENCRYPTION_MASTER_KEY,
  };

  const worker = new Worker(
    QUEUE_NAMES.LEAD_EXTRACTION,
    async (job: Job) => {
      const payload = leadExtractionJobSchema.parse(job.data);
      return processLeadExtractionJob(
        { prisma: rawPrisma, leadIntel, sheetsSyncQueue, platformKeys },
        payload,
      );
    },
    {
      connection,
      concurrency: 5,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, errMessage: err.message },
      'Lead extraction job failed',
    );
  });

  return worker;
}
