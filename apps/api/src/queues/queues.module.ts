import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { Queue, QueueEvents } from '@replymate/database';
import { MemoryRedis as Redis } from '@replymate/database';
import {
  DailySummaryJobPayload,
  EMAIL_JOB_NAMES,
  EmailJobPayload,
  KnowledgeIngestionJobPayload,
  LeadExportJobPayload,
  OutgoingMessageJobPayload,
  QUEUE_NAMES,
  RagReplyJobPayload,
  SheetsSyncJobPayload,
  TestBotResponseDto,
  WhatsAppControlJobPayload,
} from '@replymate/shared';
import { getApiEnv } from '../config/env.schema';

@Injectable()
export class QueuesService implements OnModuleDestroy {
  private readonly redis: Redis;
  private readonly eventsRedis: Redis;
  readonly emailQueue: Queue<EmailJobPayload>;
  readonly whatsappControlQueue: Queue<WhatsAppControlJobPayload>;
  readonly outgoingMessagesQueue: Queue<OutgoingMessageJobPayload>;
  readonly knowledgeIngestionQueue: Queue<KnowledgeIngestionJobPayload>;
  readonly ragReplyQueue: Queue<RagReplyJobPayload, TestBotResponseDto>;
  readonly ragReplyEvents: QueueEvents;
  readonly leadExportQueue: Queue<LeadExportJobPayload>;
  readonly sheetsSyncQueue: Queue<SheetsSyncJobPayload>;
  readonly dailySummaryQueue: Queue<DailySummaryJobPayload>;

  constructor() {
    const env = getApiEnv();
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
    this.eventsRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

    const defaultOpts = {
      attempts: 4,
      backoff: { type: 'exponential' as const, delay: 2000 },
      removeOnComplete: 500,
      removeOnFail: 1000,
    };

    this.emailQueue = new Queue<EmailJobPayload>(QUEUE_NAMES.EMAIL, {
      connection: this.redis,
      defaultJobOptions: defaultOpts,
    });

    this.whatsappControlQueue = new Queue<WhatsAppControlJobPayload>(QUEUE_NAMES.WHATSAPP_CONTROL, {
      connection: this.redis,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 200,
        removeOnFail: 500,
      },
    });

    this.outgoingMessagesQueue = new Queue<OutgoingMessageJobPayload>(
      QUEUE_NAMES.OUTGOING_MESSAGES,
      {
        connection: this.redis,
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 500,
          removeOnFail: 1000,
        },
      },
    );

    this.knowledgeIngestionQueue = new Queue<KnowledgeIngestionJobPayload>(
      QUEUE_NAMES.KNOWLEDGE_INGESTION,
      {
        connection: this.redis,
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: 'exponential', delay: 3000 },
          removeOnComplete: 200,
          removeOnFail: 500,
        },
      },
    );

    this.ragReplyQueue = new Queue<RagReplyJobPayload, TestBotResponseDto>(
      QUEUE_NAMES.RAG_REPLY,
      {
        connection: this.redis,
        defaultJobOptions: {
          attempts: 1,
          removeOnComplete: 200,
          removeOnFail: 200,
        },
      },
    );

    this.ragReplyEvents = new QueueEvents(QUEUE_NAMES.RAG_REPLY, {
      connection: this.eventsRedis,
    });

    this.leadExportQueue = new Queue<LeadExportJobPayload>(QUEUE_NAMES.LEAD_EXPORT, {
      connection: this.redis,
      defaultJobOptions: { attempts: 2, removeOnComplete: 200, removeOnFail: 200 },
    });

    this.sheetsSyncQueue = new Queue<SheetsSyncJobPayload>(QUEUE_NAMES.SHEETS_SYNC, {
      connection: this.redis,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 4000 },
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    });

    this.dailySummaryQueue = new Queue<DailySummaryJobPayload>(QUEUE_NAMES.DAILY_SUMMARY, {
      connection: this.redis,
      defaultJobOptions: { attempts: 2, removeOnComplete: 100, removeOnFail: 100 },
    });
  }

  async enqueueEmail(payload: EmailJobPayload): Promise<void> {
    const jobName =
      payload.kind === 'SEND_INVITE'
        ? EMAIL_JOB_NAMES.SEND_INVITE
        : payload.kind === 'SEND_LOGIN_OTP'
          ? EMAIL_JOB_NAMES.SEND_LOGIN_OTP
          : payload.kind === 'SEND_USAGE_LIMIT_ALERT'
            ? EMAIL_JOB_NAMES.SEND_USAGE_LIMIT_ALERT
            : EMAIL_JOB_NAMES.SEND_WHATSAPP_LOGGED_OUT_ALERT;

    await this.emailQueue.add(jobName, payload);
  }

  async enqueueWhatsAppControl(payload: WhatsAppControlJobPayload): Promise<void> {
    await this.whatsappControlQueue.add(`wa-${payload.action.toLowerCase()}`, payload);
  }

  async enqueueOutgoingMessage(payload: OutgoingMessageJobPayload): Promise<void> {
    await this.outgoingMessagesQueue.add('wa-outbound', payload);
  }

  async enqueueKnowledgeIngestion(payload: KnowledgeIngestionJobPayload): Promise<void> {
    await this.knowledgeIngestionQueue.add('ingest-document', payload);
  }

  async runRagReplyAndWait(payload: RagReplyJobPayload): Promise<TestBotResponseDto> {
    const job = await this.ragReplyQueue.add('rag-reply', payload);
    return job.waitUntilFinished(this.ragReplyEvents, 50_000);
  }

  async enqueueLeadExport(payload: LeadExportJobPayload): Promise<void> {
    await this.leadExportQueue.add('export-leads', payload);
  }

  async enqueueSheetsSync(payload: SheetsSyncJobPayload): Promise<void> {
    await this.sheetsSyncQueue.add('sync-leads', payload);
  }

  async enqueueDailySummary(payload: DailySummaryJobPayload): Promise<void> {
    await this.dailySummaryQueue.add('daily-summary', payload);
  }

  async onModuleDestroy(): Promise<void> {
    await this.ragReplyEvents.close();
    await Promise.all([
      this.emailQueue.close(),
      this.whatsappControlQueue.close(),
      this.outgoingMessagesQueue.close(),
      this.knowledgeIngestionQueue.close(),
      this.ragReplyQueue.close(),
      this.leadExportQueue.close(),
      this.sheetsSyncQueue.close(),
      this.dailySummaryQueue.close(),
    ]);
    await this.redis.quit();
    await this.eventsRedis.quit();
  }
}

@Global()
@Module({
  providers: [QueuesService],
  exports: [QueuesService],
})
export class QueuesModule { }
