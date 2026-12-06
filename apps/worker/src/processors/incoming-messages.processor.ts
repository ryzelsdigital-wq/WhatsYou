import { Job, Queue, Worker } from '@replymate/database';
import type { ConnectionOptions } from '@replymate/database';
import type { MemoryRedis as Redis } from '@replymate/database';
import {
  createRedactedLogger,
  createTranscriptionProvider,
  estimateTokenCostMicros,
  evaluateBusinessHours,
  ObjectStorageService,
  PlatformLlmKeys,
  RagPipelineService,
} from '@replymate/core';
import { getRawPrismaClient, PrismaClient, runWithTenantContext } from '@replymate/database';
import {
  EmailJobPayload,
  IncomingMessageJobPayload,
  incomingMessageJobSchema,
  LeadExtractionJobPayload,
  OutgoingMessageJobPayload,
  QUEUE_NAMES,
} from '@replymate/shared';
import type { WorkerEnv } from '../config/env.schema';

const logger = createRedactedLogger('worker-wa-inbound-queue');

export interface IncomingWorkerDeps {
  prisma: PrismaClient;
  redis: Pick<Redis, 'publish'>;
  emailQueue: Pick<Queue<EmailJobPayload>, 'add'>;
  outgoingQueue: Pick<Queue<OutgoingMessageJobPayload>, 'add'>;
  leadExtractionQueue: Pick<Queue<LeadExtractionJobPayload>, 'add'>;
  storage: Pick<ObjectStorageService, 'downloadBuffer'>;
  ragService: Pick<RagPipelineService, 'generateGroundedReply' | 'generateHandoffAlert'>;
  platformKeys: PlatformLlmKeys;
  appUrl: string;
}

function getPeriodKey(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function normalizeOwnerJid(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return null;
  return `${digits}@s.whatsapp.net`;
}

async function publishInboxEvent(
  redis: Pick<Redis, 'publish'>,
  tenantId: string,
  conversationId: string,
  type: 'message' | 'handoff' | 'resume_ai' | 'delivery',
): Promise<void> {
  await redis
    .publish(
      `inbox:events:${tenantId}`,
      JSON.stringify({
        type,
        tenantId,
        conversationId,
        timestamp: new Date().toISOString(),
      }),
    )
    .catch(() => {});
}

export async function processIncomingWhatsAppMessage(
  deps: IncomingWorkerDeps,
  payload: IncomingMessageJobPayload,
): Promise<{ status: string; conversationId?: string; bubblesQueued?: number }> {
  const { prisma, platformKeys } = deps;
  const { tenantId } = payload;

  return runWithTenantContext({ tenantId, role: 'SYSTEM_WORKER' }, async () => {
    // 1. Idempotency check so duplicate Baileys events never double-reply
    const existingInbound = await prisma.message.findUnique({
      where: {
        tenantId_whatsappMessageId: {
          tenantId,
          whatsappMessageId: payload.whatsappMessageId,
        },
      },
      select: { id: true, conversationId: true },
    });
    if (existingInbound) {
      return { status: 'DUPLICATE_SKIPPED', conversationId: existingInbound.conversationId };
    }

    const periodKey = getPeriodKey();
    const messageDate = new Date(payload.timestamp);

    const [tenant, settings] = await Promise.all([
      prisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        include: { plan: true },
      }),
      prisma.tenantAiSettings.upsert({
        where: { tenantId },
        create: { tenantId },
        update: {},
      }),
    ]);

    // 2. Transcribe inbound AUDIO voice notes if available
    let transcript: string | null = null;
    let transcribeModel: string | null = null;
    let transcribeTokensIn = 0;
    let transcribeTokensOut = 0;
    let transcribeProvider: 'OPENAI' | 'GEMINI' = 'OPENAI';

    if (payload.messageType === 'AUDIO' && payload.mediaStorageKey) {
      const transcriber = createTranscriptionProvider(settings, platformKeys);
      if (transcriber) {
        try {
          const audioBuffer = await deps.storage.downloadBuffer(payload.mediaStorageKey);
          const result = await transcriber.client.transcribeAudio({
            audioBuffer,
            fileName: `${payload.whatsappMessageId}.ogg`,
            mimeType: payload.mimeType ?? 'audio/ogg',
            model: transcriber.model,
          });
          transcript = result.text || null;
          transcribeModel = result.model;
          transcribeTokensIn = result.tokensInput;
          transcribeTokensOut = result.tokensOutput;
          transcribeProvider = transcriber.client.provider === 'GEMINI' ? 'GEMINI' : 'OPENAI';
        } catch (err) {
          logger.warn(
            {
              tenantId,
              errMessage: err instanceof Error ? err.message : 'Transcription failed',
            },
            'Audio transcription failed; falling back to human handoff if needed',
          );
        }
      }
    }

    const storedContent =
      payload.messageType === 'AUDIO'
        ? transcript ?? '[Voice note received]'
        : payload.text || (payload.messageType === 'IMAGE' ? '[Image received]' : '');

    // 3. Upsert Lead + Conversation and store inbound Message atomically
    const { lead, conversation } = await prisma.$transaction(async (tx) => {
      const savedContact = await tx.whatsAppSavedName.findFirst({
        where: {
          tenantId,
          jid: { in: [payload.remoteJid, `${payload.phoneNumber}@s.whatsapp.net`] },
        },
        select: { name: true },
      });

      // Match the lead through the existing chat first (stable remoteJid), so a
      // contact first stored under a WhatsApp LID gets its real number corrected.
      const existingConv = await tx.conversation.findUnique({
        where: { tenantId_remoteJid: { tenantId, remoteJid: payload.remoteJid } },
        select: { lead: { select: { id: true, name: true, phoneNumber: true } } },
      });
      let existingLead: { id: string; name: string | null } | null = null;
      if (existingConv?.lead) {
        existingLead = existingConv.lead;
        if (existingConv.lead.phoneNumber !== payload.phoneNumber) {
          const taken = await tx.lead.findUnique({
            where: { tenantId_phoneNumber: { tenantId, phoneNumber: payload.phoneNumber } },
            select: { id: true },
          });
          if (!taken) {
            await tx.lead.update({
              where: { id: existingConv.lead.id },
              data: { phoneNumber: payload.phoneNumber },
            });
          }
        }
      } else {
        existingLead = await tx.lead.findUnique({
          where: {
            tenantId_phoneNumber: { tenantId, phoneNumber: payload.phoneNumber },
          },
          select: { id: true, name: true },
        });
      }

      const upsertedLead = existingLead
        ? await tx.lead.update({
            where: { id: existingLead.id },
            data: {
              lastMessageAt: messageDate,
              ...(!existingLead.name && payload.pushName ? { name: payload.pushName } : {}),
            },
          })
        : await tx.lead.create({
            data: {
              tenantId,
              phoneNumber: payload.phoneNumber,
              name: savedContact?.name ?? payload.pushName,
              contactName: savedContact?.name ?? null,
              source: 'WHATSAPP',
              lastMessageAt: messageDate,
            },
          });

      const upsertedConversation = await tx.conversation.upsert({
        where: {
          tenantId_remoteJid: { tenantId, remoteJid: payload.remoteJid },
        },
        create: {
          tenantId,
          leadId: upsertedLead.id,
          remoteJid: payload.remoteJid,
          mode: 'AI',
          unreadCount: 1,
          lastMessageAt: messageDate,
          lastMessagePreview: storedContent.slice(0, 140),
        },
        update: {
          unreadCount: { increment: 1 },
          lastMessageAt: messageDate,
          lastMessagePreview: storedContent.slice(0, 140),
        },
      });

      await tx.message.create({
        data: {
          tenantId,
          conversationId: upsertedConversation.id,
          whatsappMessageId: payload.whatsappMessageId,
          direction: 'INBOUND',
          senderType: 'CUSTOMER',
          messageType: payload.messageType,
          content: storedContent,
          transcript,
          mediaStorageKey: payload.mediaStorageKey ?? null,
          status: 'DELIVERED',
          createdAt: messageDate,
        },
      });

      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: { tenantId, periodKey, whatsappMessagesInbound: 1 },
        update: { whatsappMessagesInbound: { increment: 1 } },
      });

      if (transcribeModel) {
        await tx.aiUsageLog.create({
          data: {
            tenantId,
            conversationId: upsertedConversation.id,
            provider: transcribeProvider,
            model: transcribeModel,
            operation: 'TRANSCRIBE',
            tokensInput: transcribeTokensIn,
            tokensOutput: transcribeTokensOut,
            costMicros: estimateTokenCostMicros({
              model: transcribeModel,
              tokensInput: transcribeTokensIn,
              tokensOutput: transcribeTokensOut,
            }),
            usedOwnKey: settings.useOwnApiKey && settings.provider === transcribeProvider,
          },
        });
      }

      return { lead: upsertedLead, conversation: upsertedConversation };
    });

    await publishInboxEvent(deps.redis, tenantId, conversation.id, 'message');

    const scheduleLeadExtraction = async () => {
      await deps.leadExtractionQueue
        .add(
          'extract-lead',
          { tenantId, conversationId: conversation.id, leadId: lead.id },
          {
            jobId: `lead_${tenantId}_${conversation.id}_${Date.now()}`,
            delay: 4000,
            removeOnComplete: 500,
            removeOnFail: 500,
          },
        )
        .catch(() => {});
    };

    // 4. Respect HUMAN takeover mode or paused auto-reply
    if (conversation.mode === 'HUMAN' || !settings.autoReplyEnabled) {
      await scheduleLeadExtraction();
      return {
        status: conversation.mode === 'HUMAN' ? 'HUMAN_MODE_SKIPPED' : 'AUTOREPLY_DISABLED',
        conversationId: conversation.id,
      };
    }

    // 5. Business hours away message (sent at most once per closed window)
    const hoursEval = evaluateBusinessHours({
      enabled: settings.businessHoursEnabled,
      timezone: settings.timezone || tenant.timezone,
      businessHoursJson: settings.businessHoursJson,
    });
    if (!hoursEval.isOpen) {
      if (conversation.awayWindowKey !== hoursEval.windowKey) {
        const awayMsg = await prisma.$transaction(async (tx) => {
          await tx.conversation.update({
            where: { id: conversation.id },
            data: {
              awayWindowKey: hoursEval.windowKey,
              awayMessageSentAt: new Date(),
              lastMessageAt: new Date(),
              lastMessagePreview: settings.awayMessage.slice(0, 140),
            },
          });
          return tx.message.create({
            data: {
              tenantId,
              conversationId: conversation.id,
              direction: 'OUTBOUND',
              senderType: 'SYSTEM',
              messageType: 'TEXT',
              content: settings.awayMessage,
              status: 'QUEUED',
            },
          });
        });

        await deps.outgoingQueue.add('wa-outbound', {
          tenantId,
          remoteJid: payload.remoteJid,
          text: settings.awayMessage,
          isOwnerSystemAlert: false,
          correlationId: `away_${awayMsg.id}`,
          messageId: awayMsg.id,
          conversationId: conversation.id,
        });
        await publishInboxEvent(deps.redis, tenantId, conversation.id, 'message');
        await scheduleLeadExtraction();
        return { status: 'AWAY_MESSAGE_SENT', conversationId: conversation.id, bubblesQueued: 1 };
      }

      await scheduleLeadExtraction();
      return { status: 'AWAY_ALREADY_SENT', conversationId: conversation.id };
    }

    // 6. Helper for graceful human handoff + owner WhatsApp alert
    const triggerHandoff = async (params: {
      reason: string;
      customerPromptText: string;
      bubblesToSend?: string[];
      history: Array<{ role: 'customer' | 'assistant'; content: string }>;
    }) => {
      await prisma.$transaction(async (tx) => {
        await tx.conversation.update({
          where: { id: conversation.id },
          data: {
            mode: 'HUMAN',
            handedOffAt: new Date(),
            handoffReason: params.reason.slice(0, 300),
          },
        });
        await tx.notification.create({
          data: {
            tenantId,
            type: 'HUMAN_HANDOFF',
            title: `Human reply needed: ${lead.name || payload.phoneNumber}`,
            body: params.reason.slice(0, 300),
            metadata: {
              conversationId: conversation.id,
              leadId: lead.id,
              phoneNumber: payload.phoneNumber,
            },
          },
        });
      });

      if (params.bubblesToSend && params.bubblesToSend.length > 0) {
        for (const text of params.bubblesToSend.slice(0, 3)) {
          const msg = await prisma.message.create({
            data: {
              tenantId,
              conversationId: conversation.id,
              direction: 'OUTBOUND',
              senderType: 'AI',
              messageType: 'TEXT',
              content: text,
              status: 'QUEUED',
            },
          });
          await deps.outgoingQueue.add('wa-outbound', {
            tenantId,
            remoteJid: payload.remoteJid,
            text,
            isOwnerSystemAlert: false,
            correlationId: `handoff_${msg.id}`,
            messageId: msg.id,
            conversationId: conversation.id,
          });
        }
      }

      const ownerJid = normalizeOwnerJid(settings.ownerAlertPhone);
      if (ownerJid) {
        const alert = await deps.ragService.generateHandoffAlert({
          businessName: tenant.businessName,
          customerLabel: lead.name ? `${lead.name} (${payload.phoneNumber})` : payload.phoneNumber,
          handoffReason: params.reason,
          history: [
            ...params.history,
            { role: 'customer', content: params.customerPromptText },
          ],
          settings,
          platformKeys,
        });

        if (alert.usageRecord) {
          await prisma.aiUsageLog
            .create({
              data: {
                tenantId,
                conversationId: conversation.id,
                ...alert.usageRecord,
              },
            })
            .catch(() => {});
        }

        await deps.outgoingQueue.add('wa-outbound', {
          tenantId,
          remoteJid: ownerJid,
          text: alert.alertText,
          isOwnerSystemAlert: true,
          correlationId: `owner_alert_${conversation.id}_${Date.now()}`,
        });
      }

      await publishInboxEvent(deps.redis, tenantId, conversation.id, 'handoff');
    };

    // Fetch last 6 messages prior to the current one for context
    const recentDbMessages = await prisma.message.findMany({
      where: {
        tenantId,
        conversationId: conversation.id,
        whatsappMessageId: { not: payload.whatsappMessageId },
      },
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: { direction: true, content: true },
    });
    const history = recentDbMessages
      .reverse()
      .map((m) => ({
        role: m.direction === 'INBOUND' ? ('customer' as const) : ('assistant' as const),
        content: m.content,
      }));

    // Handle media without text/transcript gracefully via human handoff
    const queryText = payload.messageType === 'AUDIO' ? (transcript ?? '') : payload.text.trim();
    if (!queryText) {
      const reason =
        payload.messageType === 'AUDIO'
          ? 'Customer sent a voice note that could not be transcribed.'
          : 'Customer sent an image without caption.';
      await triggerHandoff({
        reason,
        customerPromptText: storedContent,
        bubblesToSend: [settings.fallbackMessage],
        history,
      });
      await scheduleLeadExtraction();
      return { status: 'MEDIA_HANDOFF', conversationId: conversation.id, bubblesQueued: 1 };
    }

    // 7. Atomically verify and consume monthly AI reply quota
    const monthlyLimit = tenant.overrideMonthlyReplies ?? tenant.plan.monthlyReplies;
    const quotaOutcome = await prisma.$transaction(async (tx) => {
      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: { tenantId, periodKey },
        update: {},
      });

      const updated = await tx.tenantUsage.updateMany({
        where: {
          tenantId,
          periodKey,
          aiRepliesUsed: { lt: monthlyLimit },
        },
        data: { aiRepliesUsed: { increment: 1 } },
      });

      if (updated.count === 1) {
        return { allowed: true as const };
      }

      const usageNow = await tx.tenantUsage.findUniqueOrThrow({
        where: { tenantId_periodKey: { tenantId, periodKey } },
      });

      const notifyClaim = await tx.tenantUsage.updateMany({
        where: {
          tenantId,
          periodKey,
          limitReachedNotifiedAt: null,
        },
        data: { limitReachedNotifiedAt: new Date() },
      });

      let ownerToNotify: { id: string; email: string; name: string } | null = null;
      if (notifyClaim.count === 1) {
        ownerToNotify = await tx.user.findFirst({
          where: { tenantId, role: 'CLIENT_OWNER', status: 'ACTIVE' },
          select: { id: true, email: true, name: true },
        });
        await tx.notification.create({
          data: {
            tenantId,
            userId: ownerToNotify?.id ?? null,
            type: 'USAGE_LIMIT_REACHED',
            title: 'Monthly AI reply limit reached',
            body: `You have reached your monthly quota of ${monthlyLimit} AI replies for ${periodKey}. AI auto-replies are paused until renewal or upgrade.`,
            metadata: { periodKey, used: usageNow.aiRepliesUsed, limit: monthlyLimit },
          },
        });
      }

      return {
        allowed: false as const,
        used: usageNow.aiRepliesUsed,
        ownerToNotify,
        shouldNotifyEmail: notifyClaim.count === 1,
      };
    });

    if (!quotaOutcome.allowed) {
      if (quotaOutcome.shouldNotifyEmail && quotaOutcome.ownerToNotify) {
        await deps.emailQueue.add('send-usage-limit-alert', {
          kind: 'SEND_USAGE_LIMIT_ALERT',
          tenantId,
          toEmail: quotaOutcome.ownerToNotify.email,
          ownerName: quotaOutcome.ownerToNotify.name,
          businessName: tenant.businessName,
          periodKey,
          usedReplies: quotaOutcome.used,
          monthlyLimit,
          dashboardUrl: `${deps.appUrl}/dashboard`,
        });
      }
      await scheduleLeadExtraction();
      return { status: 'QUOTA_EXCEEDED', conversationId: conversation.id };
    }

    // 8. Run Query Rewrite + Hybrid pgvector/FTS RAG + Structured Reply
    const ragOutput = await deps.ragService.generateGroundedReply({
      tenantId,
      query: queryText,
      source: 'WHATSAPP',
      conversationId: conversation.id,
      history,
      platformKeys,
      prisma,
    });

    const bubbles = ragOutput.messages.slice(0, 3);
    const chunkIds = ragOutput.sources.map((s) => s.chunkId);
    const lastBubbleText = bubbles[bubbles.length - 1] ?? settings.fallbackMessage;

    const createdMessages = await prisma.$transaction(async (tx) => {
      if (ragOutput.usageRecords.length > 0) {
        await tx.aiUsageLog.createMany({
          data: ragOutput.usageRecords.map((u) => ({
            tenantId,
            conversationId: conversation.id,
            provider: u.provider,
            model: u.model,
            operation: u.operation,
            tokensInput: u.tokensInput,
            tokensOutput: u.tokensOutput,
            costMicros: u.costMicros,
            usedOwnKey: u.usedOwnKey,
          })),
        });
      }

      await tx.tenantUsage.upsert({
        where: { tenantId_periodKey: { tenantId, periodKey } },
        create: {
          tenantId,
          periodKey,
          tokensInput: ragOutput.tokensInput,
          tokensOutput: ragOutput.tokensOutput,
          estimatedCostMicros: ragOutput.estimatedCostMicros,
        },
        update: {
          tokensInput: { increment: ragOutput.tokensInput },
          tokensOutput: { increment: ragOutput.tokensOutput },
          estimatedCostMicros: { increment: ragOutput.estimatedCostMicros },
        },
      });

      const saved = [];
      for (let i = 0; i < bubbles.length; i++) {
        const msg = await tx.message.create({
          data: {
            tenantId,
            conversationId: conversation.id,
            direction: 'OUTBOUND',
            senderType: 'AI',
            messageType: 'TEXT',
            content: bubbles[i]!,
            status: 'QUEUED',
            aiModelUsed: ragOutput.modelUsed,
            confidenceScore: ragOutput.confidence,
            ragChunkIds: chunkIds,
            ...(i === 0
              ? {
                  tokensPrompt: ragOutput.tokensInput,
                  tokensCompletion: ragOutput.tokensOutput,
                  estimatedCostMicros: ragOutput.estimatedCostMicros,
                }
              : {}),
          },
        });
        saved.push(msg);
      }

      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          lastMessageAt: new Date(),
          lastMessagePreview: lastBubbleText.slice(0, 140),
        },
      });

      return saved;
    });

    for (const msg of createdMessages) {
      await deps.outgoingQueue.add('wa-outbound', {
        tenantId,
        remoteJid: payload.remoteJid,
        text: msg.content,
        isOwnerSystemAlert: false,
        correlationId: `ai_${msg.id}`,
        messageId: msg.id,
        conversationId: conversation.id,
      });
    }

    const needsHandoff =
      ragOutput.handoff ||
      ragOutput.usedFallback ||
      ragOutput.confidence < settings.minConfidenceThreshold;

    if (needsHandoff) {
      await triggerHandoff({
        reason:
          ragOutput.handoffReason ||
          `Low AI confidence (${Math.round(ragOutput.confidence * 100)}%).`,
        customerPromptText: queryText,
        history,
      });
    } else {
      await publishInboxEvent(deps.redis, tenantId, conversation.id, 'message');
    }

    await scheduleLeadExtraction();

    logger.info(
      {
        tenantId,
        conversationId: conversation.id,
        bubblesQueued: createdMessages.length,
        handoff: needsHandoff,
      },
      'Processed incoming WhatsApp message through AI RAG pipeline',
    );

    return {
      status: needsHandoff ? 'AI_REPLIED_WITH_HANDOFF' : 'AI_REPLIED',
      conversationId: conversation.id,
      bubblesQueued: createdMessages.length,
    };
  });
}

export function createIncomingMessagesWorker(params: {
  connection: ConnectionOptions;
  redis: Redis;
  env: WorkerEnv;
  emailQueue: Queue<EmailJobPayload>;
  outgoingQueue: Queue<OutgoingMessageJobPayload>;
  leadExtractionQueue: Queue<LeadExtractionJobPayload>;
  storage: ObjectStorageService;
}): Worker {
  const rawPrisma = getRawPrismaClient();
  const ragService = new RagPipelineService();
  const platformKeys: PlatformLlmKeys = {
    openaiApiKey: params.env.OPENAI_API_KEY || undefined,
    geminiApiKey: params.env.GEMINI_API_KEY || undefined,
    anthropicApiKey: params.env.ANTHROPIC_API_KEY || undefined,
    masterKeyHex: params.env.ENCRYPTION_MASTER_KEY,
  };

  const deps: IncomingWorkerDeps = {
    prisma: rawPrisma,
    redis: params.redis,
    emailQueue: params.emailQueue,
    outgoingQueue: params.outgoingQueue,
    leadExtractionQueue: params.leadExtractionQueue,
    storage: params.storage,
    ragService,
    platformKeys,
    appUrl: params.env.APP_URL,
  };

  const worker = new Worker(
    QUEUE_NAMES.INCOMING_MESSAGES,
    async (job: Job) => {
      const payload = incomingMessageJobSchema.parse(job.data);
      return processIncomingWhatsAppMessage(deps, payload);
    },
    {
      connection: params.connection,
      concurrency: 10,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, errMessage: err.message },
      'Incoming message AI pipeline job failed',
    );
  });

  return worker;
}
