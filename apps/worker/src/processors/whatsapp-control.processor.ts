import { Job, Worker } from '@replymate/database';
import type { ConnectionOptions } from '@replymate/database';
import { createRedactedLogger } from '@replymate/core';
import { QUEUE_NAMES, whatsAppControlJobSchema } from '@replymate/shared';
import type { WhatsAppSessionManager } from '../whatsapp/whatsapp-session.manager';

const logger = createRedactedLogger('worker-wa-control');

export function createWhatsAppControlWorker(
  connection: ConnectionOptions,
  sessionManager: WhatsAppSessionManager,
): Worker {
  const worker = new Worker(
    QUEUE_NAMES.WHATSAPP_CONTROL,
    async (job: Job) => {
      const payload = whatsAppControlJobSchema.parse(job.data);
      logger.info({ tenantId: payload.tenantId, action: payload.action }, 'Processing WhatsApp control job');

      if (payload.action === 'CONNECT') {
        await sessionManager.startSession(payload.tenantId, true);
      } else if (payload.action === 'LOGOUT') {
        await sessionManager.logoutSession(payload.tenantId);
      } else if (payload.action === 'STOP') {
        await sessionManager.stopSession(payload.tenantId);
      }

      return { ok: true };
    },
    {
      connection,
      concurrency: 5,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, errMessage: err.message },
      'WhatsApp control job failed',
    );
  });

  return worker;
}
