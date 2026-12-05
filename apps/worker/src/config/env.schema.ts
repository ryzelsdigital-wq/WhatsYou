import os from 'node:os';
import { z } from 'zod';

const workerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  APP_URL: z.string().url().default('http://localhost:3000'),
  WORKER_ID: z
    .string()
    .optional()
    .transform((v) => v?.trim() || `worker-${os.hostname()}-${process.pid}`),
  DATABASE_URL: z.string().min(1),
  // Unused: queues and pub/sub run in-process (MySQL + memory), kept for compatibility
  REDIS_URL: z.string().optional(),
  ENCRYPTION_MASTER_KEY: z.string().length(64),
  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().min(1).default('ReplyMate <no-reply@replymate.local>'),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ENDPOINT: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_NAME: z.string().default('replymate-uploads'),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function loadWorkerEnv(): WorkerEnv {
  return workerEnvSchema.parse(process.env);
}
