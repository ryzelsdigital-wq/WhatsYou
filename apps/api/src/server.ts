import { createServer, Server as NetServer } from 'node:net';
import type { Server } from 'node:http';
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
  // Bind to loopback when embedded so the API is only reachable through the web proxy
  if (process.env.EMBEDDED_BACKEND === 'true') {
    // Hosts like Hostinger (LiteSpeed) intercept http.Server.listen() and ignore a
    // second call, so accept loopback TCP connections with a plain net.Server and
    // hand each socket to Nest's HTTP server.
    await app.init();
    const httpServer = app.getHttpServer() as Server;
    const tcp = createServer((socket) => httpServer.emit('connection', socket));
    await new Promise<void>((resolve, reject) => {
      tcp.once('error', reject);
      (NetServer.prototype.listen as (...args: unknown[]) => NetServer).call(tcp, listenPort, '127.0.0.1', () =>
        resolve(),
      );
    });
  } else {
    await app.listen(listenPort);
  }
  logger.info({ port: listenPort }, 'ReplyMate API listening');
}

