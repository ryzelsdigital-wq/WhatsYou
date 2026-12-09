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

export async function startApi(port?: number): Promise<void> {
  const env = getApiEnv();
  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn'],
    // Raw request bodies are kept for checking payment webhook signatures
    rawBody: true,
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

  const listenPort = port ?? env.API_PORT;
  if (process.env.EMBEDDED_BACKEND === 'true') {
    // Embedded in the web app: no listening port. The web server's HTTP bridge
    // (apps/web/scripts/http-bridge.cjs) hands /api/v1/* requests to this handler.
    await app.init();
    (globalThis as { __replymateApiHandler?: unknown }).__replymateApiHandler = app
      .getHttpAdapter()
      .getInstance();
  } else {
    await app.listen(listenPort);
  }
  logger.info({ port: process.env.EMBEDDED_BACKEND === 'true' ? 'embedded' : listenPort }, 'ReplyMate API listening');
}

