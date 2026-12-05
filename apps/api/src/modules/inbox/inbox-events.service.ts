import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { MemoryRedis as Redis } from '@replymate/database';
import { Observable, interval, map, merge } from 'rxjs';
import { createRedactedLogger } from '@replymate/core';
import { InboxRealtimeEvent, inboxRealtimeEventSchema } from '@replymate/shared';
import { getApiEnv } from '../../config/env.schema';

const logger = createRedactedLogger('api-inbox-events');

@Injectable()
export class InboxEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly subRedis: Redis;
  private readonly pubRedis: Redis;
  private readonly listeners = new Map<string, Set<(event: InboxRealtimeEvent) => void>>();

  constructor() {
    const env = getApiEnv();
    this.subRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
    this.pubRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  }

  async onModuleInit(): Promise<void> {
    await this.subRedis.psubscribe('inbox:events:*');
    this.subRedis.on('pmessage', (_pattern, channel, message) => {
      const tenantId = channel.replace('inbox:events:', '');
      const set = this.listeners.get(tenantId);
      if (!set || set.size === 0) return;

      try {
        const parsed = inboxRealtimeEventSchema.parse(JSON.parse(message));
        for (const fn of set) {
          fn(parsed);
        }
      } catch (err) {
        logger.warn(
          { tenantId, errMessage: err instanceof Error ? err.message : 'Invalid inbox event' },
          'Ignored malformed inbox realtime event',
        );
      }
    });
  }

  async publish(event: InboxRealtimeEvent): Promise<void> {
    await this.pubRedis
      .publish(`inbox:events:${event.tenantId}`, JSON.stringify(event))
      .catch(() => {});
  }

  streamForTenant(tenantId: string): Observable<{ type?: string; data: unknown }> {
    const events$ = new Observable<{ type: string; data: InboxRealtimeEvent }>((subscriber) => {
      let set = this.listeners.get(tenantId);
      if (!set) {
        set = new Set();
        this.listeners.set(tenantId, set);
      }

      const handler = (evt: InboxRealtimeEvent) => {
        subscriber.next({ type: 'inbox', data: evt });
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
    await this.subRedis.punsubscribe('inbox:events:*').catch(() => {});
    await this.subRedis.quit();
    await this.pubRedis.quit();
  }
}
