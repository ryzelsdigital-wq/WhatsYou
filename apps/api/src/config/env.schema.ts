import { z } from 'zod';

const apiEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  APP_URL: z.string().url().default('http://localhost:3000'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1),
  // Unused: queues and pub/sub run in-process (MySQL + memory), kept for compatibility
  REDIS_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  ENCRYPTION_MASTER_KEY: z.string().length(64),
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ENDPOINT: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_NAME: z.string().default('replymate-uploads'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  // Paddle billing (optional: billing shows plans and usage without it)
  PADDLE_ENVIRONMENT: z.enum(['sandbox', 'production']).default('sandbox'),
  PADDLE_API_KEY: z.string().optional(),
  PADDLE_CLIENT_TOKEN: z.string().optional(),
  PADDLE_WEBHOOK_SECRET: z.string().optional(),
  // Self-signup with a free trial
  ALLOW_SELF_SIGNUP: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(14),
  DEV_STATIC_OTP: z
    .string()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined))
    .refine((v) => !v || /^\d{6}$/.test(v), 'DEV_STATIC_OTP must be exactly 6 digits.'),
})
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.DEV_STATIC_OTP) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DEV_STATIC_OTP'],
        message: 'DEV_STATIC_OTP is strictly forbidden when NODE_ENV=production.',
      });
    }
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

let cachedEnv: ApiEnv | undefined;

export function getApiEnv(): ApiEnv {
  if (!cachedEnv) {
    cachedEnv = apiEnvSchema.parse(process.env);
  }
  return cachedEnv;
}

export function resetApiEnvCacheForTests(): void {
  cachedEnv = undefined;
}
