/**
 * In-process replacement for the ioredis commands the app uses (keys with TTL,
 * counters, pub/sub, lease scripts). The API and worker run in one Node.js
 * process, so state shared through this store is consistent without Redis.
 */
import { EventEmitter } from 'node:events';

interface Entry {
  value: string;
  expiresAt: number | null;
}

interface SharedState {
  store: Map<string, Entry>;
  bus: EventEmitter;
}

const g = globalThis as typeof globalThis & { __replymateMemoryRedis?: SharedState };
function shared(): SharedState {
  if (!g.__replymateMemoryRedis) {
    const bus = new EventEmitter();
    bus.setMaxListeners(0);
    g.__replymateMemoryRedis = { store: new Map(), bus };
    // Sweep expired keys so the map does not grow forever
    const sweep = setInterval(() => {
      const now = Date.now();
      for (const [k, e] of g.__replymateMemoryRedis!.store) {
        if (e.expiresAt !== null && e.expiresAt <= now) g.__replymateMemoryRedis!.store.delete(k);
      }
    }, 60_000);
    sweep.unref?.();
  }
  return g.__replymateMemoryRedis;
}

function patternToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

export class MemoryRedis extends EventEmitter {
  private readonly channels = new Set<string>();
  private readonly patterns = new Map<string, RegExp>();
  private readonly onPublish = (channel: string, message: string) => {
    if (this.channels.has(channel)) this.emit('message', channel, message);
    for (const [pattern, re] of this.patterns) {
      if (re.test(channel)) this.emit('pmessage', pattern, channel, message);
    }
  };

  /** Arguments are accepted for ioredis compatibility and ignored. */
  constructor(_url?: unknown, _opts?: unknown) {
    super();
    shared().bus.on('publish', this.onPublish);
  }

  duplicate(): MemoryRedis {
    return new MemoryRedis();
  }

  private live(key: string): Entry | undefined {
    const e = shared().store.get(key);
    if (!e) return undefined;
    if (e.expiresAt !== null && e.expiresAt <= Date.now()) {
      shared().store.delete(key);
      return undefined;
    }
    return e;
  }

  async get(key: string): Promise<string | null> {
    return this.live(key)?.value ?? null;
  }

  /** Supports SET key value [EX s | PX ms] [NX | XX]. */
  async set(key: string, value: string | number, ...args: Array<string | number>): Promise<'OK' | null> {
    let ttlMs: number | null = null;
    let nx = false;
    let xx = false;
    for (let i = 0; i < args.length; i++) {
      const a = String(args[i]).toUpperCase();
      if (a === 'EX') ttlMs = Number(args[++i]) * 1000;
      else if (a === 'PX') ttlMs = Number(args[++i]);
      else if (a === 'NX') nx = true;
      else if (a === 'XX') xx = true;
    }
    const exists = this.live(key) !== undefined;
    if ((nx && exists) || (xx && !exists)) return null;
    shared().store.set(key, { value: String(value), expiresAt: ttlMs === null ? null : Date.now() + ttlMs });
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    let n = 0;
    for (const k of keys.flat()) if (this.live(k) && shared().store.delete(k)) n++;
    return n;
  }

  async incr(key: string): Promise<number> {
    const e = this.live(key);
    const next = (e ? Number(e.value) || 0 : 0) + 1;
    shared().store.set(key, { value: String(next), expiresAt: e?.expiresAt ?? null });
    return next;
  }

  async expire(key: string, seconds: number): Promise<number> {
    const e = this.live(key);
    if (!e) return 0;
    e.expiresAt = Date.now() + Number(seconds) * 1000;
    return 1;
  }

  async pttl(key: string): Promise<number> {
    const e = this.live(key);
    if (!e) return -2;
    if (e.expiresAt === null) return -1;
    return Math.max(0, e.expiresAt - Date.now());
  }

  async ttl(key: string): Promise<number> {
    const ms = await this.pttl(key);
    return ms < 0 ? ms : Math.ceil(ms / 1000);
  }

  /**
   * Supports the compare-and-delete / compare-and-expire lease scripts:
   * if GET(KEYS[1]) == ARGV[1] then DEL or EXPIRE(ARGV[2]).
   */
  async eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<number> {
    const key = String(args[0]);
    const argv = args.slice(numKeys).map(String);
    const current = await this.get(key);
    if (current !== argv[0]) return 0;
    if (/"del"/i.test(script)) return this.del(key);
    if (/"expire"/i.test(script)) return this.expire(key, Number(argv[1]));
    throw new Error('MemoryRedis.eval: unsupported script');
  }

  async publish(channel: string, message: string): Promise<number> {
    shared().bus.emit('publish', channel, message);
    return 1;
  }

  async subscribe(...channels: string[]): Promise<number> {
    for (const c of channels) this.channels.add(c);
    return this.channels.size;
  }

  async unsubscribe(...channels: string[]): Promise<number> {
    if (channels.length === 0) this.channels.clear();
    for (const c of channels) this.channels.delete(c);
    return this.channels.size;
  }

  async psubscribe(...patterns: string[]): Promise<number> {
    for (const p of patterns) this.patterns.set(p, patternToRegExp(p));
    return this.patterns.size;
  }

  async punsubscribe(...patterns: string[]): Promise<number> {
    if (patterns.length === 0) this.patterns.clear();
    for (const p of patterns) this.patterns.delete(p);
    return this.patterns.size;
  }

  async quit(): Promise<'OK'> {
    this.disconnect();
    return 'OK';
  }

  disconnect(): void {
    shared().bus.off('publish', this.onPublish);
    this.channels.clear();
    this.patterns.clear();
    this.removeAllListeners();
  }
}

export default MemoryRedis;
