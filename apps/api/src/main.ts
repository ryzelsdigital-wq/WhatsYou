import path from 'node:path';
import dotenv from 'dotenv';
import 'reflect-metadata';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { NestFactory } from '@nestjs/core';
import { createRedactedLogger } from '@replymate/core';
import { AppModule } from './app.module';
import { getApiEnv } from './config/env.schema';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const logger = createRedactedLogger('api-main');

async function bootstrap(): Promise<void> {
  const env = getApiEnv();
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn'],
  });

  app.setGlobalPrefix('api/v1');
  const expressApp = app.getHttpAdapter().getInstance() as {
    disable?: (setting: string) => void;
  };
  expressApp.disable?.('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(cookieParser());
  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  });

  await app.listen(env.API_PORT);
  logger.info({ port: env.API_PORT }, 'ReplyMate API listening');
}

bootstrap().catch((err) => {
  logger.error(
    { errMessage: err instanceof Error ? err.message : 'Unknown startup error' },
    'ReplyMate API failed to start',
  );
  process.exit(1);
});
