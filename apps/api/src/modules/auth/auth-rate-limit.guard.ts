import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleDestroy,
} from '@nestjs/common';
import type { Request } from 'express';
import { MemoryRedis as Redis } from '@replymate/database';
import { getApiEnv } from '../../config/env.schema';

const WINDOW_SECONDS = 300;
const MAX_REQUESTS_PER_WINDOW = 30;

@Injectable()
export class AuthRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly redis: Redis;

  constructor() {
    const env = getApiEnv();
    this.redis = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const ip = (req.ip || req.socket?.remoteAddress || 'unknown').replace(/:/g, '_');
    const route = req.route?.path ?? req.path ?? 'auth';
    const key = `auth:rl:${route}:${ip}`;

    try {
      const count = await this.redis.incr(key);
      if (count === 1) {
        await this.redis.expire(key, WINDOW_SECONDS);
      }
      if (count > MAX_REQUESTS_PER_WINDOW) {
        throw new HttpException(
          'Too many authentication attempts. Please wait a few minutes and try again.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
    }

    return true;
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => {});
  }
}
