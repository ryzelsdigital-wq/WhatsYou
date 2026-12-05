import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { MemoryRedis as Redis } from '@replymate/database';
import { Observable, interval, map, merge } from 'rxjs';
import { createRedactedLogger } from '@replymate/core';
import { WhatsAppRealtimeEvent, whatsAppRealtimeEventSchema } from '@replymate/shared';
import { getApiEnv } from '../../config/env.schema';

const logger = createRedactedLogger('api-wa-events');

@Injectable()
export class WhatsAppEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly subRedis: Redis;
  private readonly listeners = new Map<string, Set<(event: WhatsAppRealtimeEvent) => void>>();

  constructor() {
    const env = getApiEnv();
    this.subRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  }

  async onModuleInit(): Promise<void> {
    await this.subRedis.psubscribe('wa:events:*');
    this.subRedis.on('pmessage', (_pattern, channel, message) => {
      const tenantId = channel.replace('wa:events:', '');
      const set = this.listeners.get(tenantId);
      if (!set || set.size === 0) return;

      try {
        const parsed = whatsAppRealtimeEventSchema.parse(JSON.parse(message));
        for (const fn of set) {
          fn(parsed);
        }
      } catch (err) {
        logger.warn(
          { tenantId, errMessage: err instanceof Error ? err.message : 'Invalid event payload' },
          'Ignored malformed WhatsApp realtime event',
        );
      }
    });
  }

  streamForTenant(tenantId: string): Observable<{ type?: string; data: unknown }> {
    const events$ = new Observable<{ type: string; data: WhatsAppRealtimeEvent }>((subscriber) => {
      let set = this.listeners.get(tenantId);
      if (!set) {
        set = new Set();
        this.listeners.set(tenantId, set);
      }

      const handler = (evt: WhatsAppRealtimeEvent) => {
        subscriber.next({ type: 'whatsapp', data: evt });
      };
      set.add(handler);

      return () => {
        set?.delete(handler);
        if (set && set.size === 0) {
          this.listeners.delete(tenantId);
        }
      };
    });

    const keepalive$ = interval(20_000).pipe(
      map(() => ({
        type: 'keepalive',
        data: { timestamp: new Date().toISOString() },
      })),
    );

    return merge(events$, keepalive$);
  }

  async onModuleDestroy(): Promise<void> {
    await this.subRedis.punsubscribe('wa:events:*').catch(() => {});
    await this.subRedis.quit();
  }
}
