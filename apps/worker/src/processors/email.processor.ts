import { Job, Worker } from '@replymate/database';
import type { ConnectionOptions } from '@replymate/database';
import { EmailService, createRedactedLogger } from '@replymate/core';
import { QUEUE_NAMES, emailJobPayloadSchema } from '@replymate/shared';
import type { WorkerEnv } from '../config/env.schema';

const logger = createRedactedLogger('worker-email');

export function createEmailWorker(connection: ConnectionOptions, env: WorkerEnv): Worker {
  const emailService = new EmailService({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    user: env.SMTP_USER || undefined,
    pass: env.SMTP_PASS || undefined,
    from: env.SMTP_FROM,
  });

  const worker = new Worker(
    QUEUE_NAMES.EMAIL,
    async (job: Job) => {
      const payload = emailJobPayloadSchema.parse(job.data);
      const result = await emailService.sendJobEmail(payload);

      // Log strictly non-sensitive metadata (no OTPs, invite URLs, or full contents)
      logger.info(
        {
          jobId: job.id,
          kind: payload.kind,
          tenantId: payload.tenantId,
          messageId: result.messageId,
        },
        'Dispatched email job',
      );

      return { sent: true, messageId: result.messageId };
    },
    {
      connection,
      concurrency: 5,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      {
        jobId: job?.id,
        errName: err.name,
        errMessage: err.message,
      },
      'Email job failed',
    );
  });

  return worker;
}
