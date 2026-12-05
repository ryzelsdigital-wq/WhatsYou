import { Job, Worker } from '@replymate/database';
import type { ConnectionOptions } from '@replymate/database';
import { createRedactedLogger, PlatformLlmKeys, RagPipelineService } from '@replymate/core';
import { QUEUE_NAMES, ragReplyJobSchema } from '@replymate/shared';
import type { WorkerEnv } from '../config/env.schema';

const logger = createRedactedLogger('worker-rag-reply');

export function createRagReplyWorker(connection: ConnectionOptions, env: WorkerEnv): Worker {
  const ragService = new RagPipelineService();
  const platformKeys: PlatformLlmKeys = {
    openaiApiKey: env.OPENAI_API_KEY || undefined,
    geminiApiKey: env.GEMINI_API_KEY || undefined,
    anthropicApiKey: env.ANTHROPIC_API_KEY || undefined,
    masterKeyHex: env.ENCRYPTION_MASTER_KEY,
  };

  const worker = new Worker(
    QUEUE_NAMES.RAG_REPLY,
    async (job: Job) => {
      const payload = ragReplyJobSchema.parse(job.data);
      const output = await ragService.generateGroundedReply({
        tenantId: payload.tenantId,
        query: payload.query,
        source: payload.source,
        conversationId: payload.conversationId ?? null,
        history: payload.history,
        platformKeys,
      });

      logger.info(
        {
          jobId: job.id,
          tenantId: payload.tenantId,
          source: payload.source,
          sourcesCount: output.sources.length,
          handoff: output.handoff,
        },
        'Completed RAG reply generation',
      );

      return output;
    },
    {
      connection,
      concurrency: 8,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, errMessage: err.message },
      'RAG reply worker job failed',
    );
  });

  return worker;
}

