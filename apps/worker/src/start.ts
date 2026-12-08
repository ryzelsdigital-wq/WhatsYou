import { createFlowTimersWorker } from './processors/flow-timers.processor';
import type { FlowTimerJobPayload } from './flows/flow-runner';
import path from 'node:path';
import dotenv from 'dotenv';
import { Queue } from '@replymate/database';
import { MemoryRedis as Redis } from '@replymate/database';
import { createRedactedLogger, ObjectStorageService } from '@replymate/core';
import { disconnectPrisma, encryptExistingChatData } from '@replymate/database';
import {
  DailySummaryJobPayload,
  EmailJobPayload,
  IncomingMessageJobPayload,
  LeadExtractionJobPayload,
  OutgoingMessageJobPayload,
  QUEUE_NAMES,
  SheetsSyncJobPayload,
} from '@replymate/shared';
import { loadWorkerEnv } from './config/env.schema';
import { createDailySummaryWorker } from './processors/daily-summary.processor';
import { createEmailWorker } from './processors/email.processor';
import { createIncomingMessagesWorker } from './processors/incoming-messages.processor';
import { createKnowledgeIngestionWorker } from './processors/knowledge-ingestion.processor';
import { createLeadExportWorker } from './processors/lead-export.processor';
import { createLeadExtractionWorker } from './processors/lead-extraction.processor';
import { createOutgoingMessagesWorker } from './processors/outgoing-messages.processor';
import { createRagReplyWorker } from './processors/rag-reply.processor';
import { createSheetsSyncWorker } from './processors/sheets-sync.processor';
import { createWhatsAppControlWorker } from './processors/whatsapp-control.processor';
import { WhatsAppSessionManager } from './whatsapp/whatsapp-session.manager';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const logger = createRedactedLogger('worker-main');

export async function startWorker(): Promise<void> {
  const env = loadWorkerEnv();
  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });

  const incomingQueue = new Queue<IncomingMessageJobPayload>(QUEUE_NAMES.INCOMING_MESSAGES, {
    connection: redis,
  });
  const outgoingQueue = new Queue<OutgoingMessageJobPayload>(QUEUE_NAMES.OUTGOING_MESSAGES, {
    connection: redis,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: 500,
      removeOnFail: 1000,
    },
  });
  const leadExtractionQueue = new Queue<LeadExtractionJobPayload>(QUEUE_NAMES.LEAD_EXTRACTION, {
    connection: redis,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: 500,
      removeOnFail: 500,
    },
  });
  const emailQueue = new Queue<EmailJobPayload>(QUEUE_NAMES.EMAIL, {
    connection: redis,
  });
  const sheetsSyncQueue = new Queue<SheetsSyncJobPayload>(QUEUE_NAMES.SHEETS_SYNC, {
    connection: redis,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 300,
      removeOnFail: 300,
    },
  });
  const dailySummaryQueue = new Queue<DailySummaryJobPayload>(QUEUE_NAMES.DAILY_SUMMARY, {
    connection: redis,
  });
  const flowTimerQueue = new Queue<FlowTimerJobPayload>(QUEUE_NAMES.FLOW_TIMERS, {
    connection: redis,
  });

  const storage = new ObjectStorageService({
    accountId: env.R2_ACCOUNT_ID,
    endpoint: env.R2_ENDPOINT,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucketName: env.R2_BUCKET_NAME,
    nodeEnv: env.NODE_ENV,
  });

  const sessionManager = new WhatsAppSessionManager(
    redis,
    env,
    incomingQueue,
    emailQueue,
    storage,
  );

  const emailWorker = createEmailWorker(redis, env);
  const waControlWorker = createWhatsAppControlWorker(redis, sessionManager);
  const incomingWorker = createIncomingMessagesWorker({
    connection: redis,
    redis,
    env,
    emailQueue,
    outgoingQueue,
    leadExtractionQueue,
    storage,
    flowTimerQueue,
  });
  const outgoingWorker = createOutgoingMessagesWorker(redis, redis, sessionManager);
  const knowledgeWorker = createKnowledgeIngestionWorker(redis, env, storage);
  const ragReplyWorker = createRagReplyWorker(redis, env);
  const leadExtractionWorker = createLeadExtractionWorker(redis, env, sheetsSyncQueue);
  const sheetsSyncWorker = createSheetsSyncWorker(redis, env);
  const leadExportWorker = createLeadExportWorker(redis, storage);
  const dailySummaryWorker = createDailySummaryWorker(redis, env, outgoingQueue);
  const flowTimersWorker = createFlowTimersWorker({ connection: redis, redis, outgoingQueue, flowTimerQueue });

  await dailySummaryQueue.upsertJobScheduler(
    'daily-summary-cron',
    { every: 15 * 60 * 1000 },
    { name: 'check-daily-summaries', data: { force: false } },
  );

  await sessionManager.restoreActiveSessions();

  // Encrypt chat content stored before encryption at rest was enabled
  void encryptExistingChatData()
    .then((count) => {
      if (count > 0) logger.info({ count }, 'Encrypted existing chat records at rest');
    })
    .catch((err) => {
      logger.warn({ errMessage: err instanceof Error ? err.message : 'unknown' }, 'Chat encryption backfill failed');
    });

  logger.info(
    {
      workerId: sessionManager.workerId,
      queues: [
        QUEUE_NAMES.EMAIL,
        QUEUE_NAMES.WHATSAPP_CONTROL,
        QUEUE_NAMES.INCOMING_MESSAGES,
        QUEUE_NAMES.OUTGOING_MESSAGES,
        QUEUE_NAMES.KNOWLEDGE_INGESTION,
        QUEUE_NAMES.RAG_REPLY,
        QUEUE_NAMES.LEAD_EXTRACTION,
        QUEUE_NAMES.SHEETS_SYNC,
        QUEUE_NAMES.LEAD_EXPORT,
        QUEUE_NAMES.DAILY_SUMMARY,
        QUEUE_NAMES.FLOW_TIMERS,
      ],
    },
    'ReplyMate worker started',
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down worker gracefully');
    await Promise.all([
      emailWorker.close(),
      waControlWorker.close(),
      incomingWorker.close(),
      outgoingWorker.close(),
      knowledgeWorker.close(),
      ragReplyWorker.close(),
      leadExtractionWorker.close(),
      sheetsSyncWorker.close(),
      leadExportWorker.close(),
      dailySummaryWorker.close(),
      flowTimersWorker.close(),
    ]);
    await sessionManager.shutdownAll();
    await incomingQueue.close();
    await outgoingQueue.close();
    await leadExtractionQueue.close();
    await sheetsSyncQueue.close();
    await dailySummaryQueue.close();
    await emailQueue.close();
    await redis.quit();
    await disconnectPrisma();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

