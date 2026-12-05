/**
 * MySQL-backed job queue with a BullMQ-compatible API subset (Queue, Worker,
 * QueueEvents, Job, DelayedError, UnrecoverableError). It replaces Redis so the
 * app runs on plain Hostinger hosting: jobs are stored in the QueueJob table,
 * survive restarts, and are picked up by in-process workers.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Prisma } from '@prisma/client';
import { getRawPrismaClient } from '../client';

/** Accepted for BullMQ compatibility; connections are not used. */
export type ConnectionOptions = unknown;

export interface BackoffOptions {
  type: 'fixed' | 'exponential';
  delay?: number;
}

export interface JobsOptions {
  attempts?: number;
  backoff?: number | BackoffOptions;
  delay?: number;
  jobId?: string;
  priority?: number;
  removeOnComplete?: boolean | number;
  removeOnFail?: boolean | number;
}

export interface QueueOptions {
  connection?: ConnectionOptions;
  defaultJobOptions?: JobsOptions;
}

export interface WorkerOptions {
  connection?: ConnectionOptions;
  concurrency?: number;
  /** Idle polling interval in ms (in-process adds wake workers immediately). */
  pollIntervalMs?: number;
  [key: string]: unknown;
}

/** Thrown after job.moveToDelayed(): the job is rescheduled, not failed. */
export class DelayedError extends Error {
  constructor(message = 'Job delayed') {
    super(message);
    this.name = 'DelayedError';
  }
}

/** Fails the job immediately without further retries. */
export class UnrecoverableError extends Error {
  constructor(message = 'Unrecoverable error') {
    super(message);
    this.name = 'UnrecoverableError';
  }
}

// In-process signals: wake workers on add, notify waiters on finish
const bus = new EventEmitter();
bus.setMaxListeners(0);

const LOCK_MS = 10 * 60 * 1000;
const DEFAULT_KEEP = 500;

type QueueJobRow = {
  id: string;
  queue: string;
  name: string;
  jobKey: string | null;
  data: Prisma.JsonValue;
  opts: Prisma.JsonValue;
  attemptsMade: number;
  createdAt: Date;
  result: Prisma.JsonValue | null;
  failedReason: string | null;
};

export class QueueEvents {
  constructor(
    readonly name: string,
    _opts?: { connection?: ConnectionOptions },
  ) {}
  async close(): Promise<void> {}
}

export class Job<DataType = any, ReturnType = any, NameType extends string = string> {
  readonly id: string;
  readonly name: NameType;
  readonly data: DataType;
  readonly opts: JobsOptions;
  readonly timestamp: number;
  attemptsMade: number;
  returnvalue: ReturnType | undefined;
  failedReason: string | undefined;

  constructor(
    readonly queueName: string,
    readonly dbId: string,
    row: Pick<QueueJobRow, 'name' | 'jobKey' | 'data' | 'opts' | 'attemptsMade' | 'createdAt'>,
  ) {
    this.id = row.jobKey ?? dbId;
    this.name = row.name as NameType;
    this.data = row.data as DataType;
    this.opts = (row.opts ?? {}) as JobsOptions;
    this.attemptsMade = row.attemptsMade;
    this.timestamp = row.createdAt.getTime();
  }

  async updateProgress(_progress: unknown): Promise<void> {}

  /** Reschedules the active job; the processor should then throw DelayedError. */
  async moveToDelayed(timestamp: number, _token?: string): Promise<void> {
    await getRawPrismaClient().queueJob.update({
      where: { id: this.dbId },
      data: { status: 'delayed', runAt: new Date(timestamp), lockToken: null, lockedUntil: null },
    });
    bus.emit(`delayed:${this.dbId}`);
  }

  /** Resolves with the processor result, rejects on final failure or timeout. */
  async waitUntilFinished(_events: QueueEvents, ttlMs = 60_000): Promise<ReturnType> {
    const prisma = getRawPrismaClient();
    return new Promise<ReturnType>((resolve, reject) => {
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(poll);
        bus.off(`finished:${this.dbId}`, onFinished);
        fn();
      };
      const onFinished = (status: string, payload: unknown) =>
        finish(() =>
          status === 'completed' ? resolve(payload as ReturnType) : reject(new Error(String(payload))),
        );
      bus.on(`finished:${this.dbId}`, onFinished);
      const timer = setTimeout(
        () => finish(() => reject(new Error(`Job wait timed out after ${ttlMs}ms`))),
        ttlMs,
      );
      // Fallback in case the job finished before we subscribed
      const poll = setInterval(() => {
        void prisma.queueJob
          .findUnique({ where: { id: this.dbId }, select: { status: true, result: true, failedReason: true } })
          .then((row) => {
            if (row?.status === 'completed') onFinished('completed', row.result);
            else if (row?.status === 'failed') onFinished('failed', row.failedReason ?? 'Job failed');
          })
          .catch(() => {});
      }, 1000);
    });
  }
}

export class Queue<DataType = any, ResultType = any, NameType extends string = string> {
  private readonly defaults: JobsOptions;
  private readonly schedulers = new Map<string, NodeJS.Timeout>();

  constructor(
    readonly name: string,
    opts: QueueOptions = {},
  ) {
    this.defaults = opts.defaultJobOptions ?? {};
  }

  async add(name: NameType, data: DataType, opts: JobsOptions = {}): Promise<Job<DataType, ResultType, NameType>> {
    const merged: JobsOptions = { ...this.defaults, ...opts };
    const prisma = getRawPrismaClient();
    const delay = Math.max(0, merged.delay ?? 0);
    const createData = {
      queue: this.name,
      name,
      jobKey: merged.jobId ?? null,
      data: (data ?? {}) as Prisma.InputJsonValue,
      opts: merged as Prisma.InputJsonValue,
      status: delay > 0 ? 'delayed' : 'waiting',
      priority: merged.priority ?? 0,
      runAt: new Date(Date.now() + delay),
    };
    let row: QueueJobRow;
    try {
      row = await prisma.queueJob.create({ data: createData });
    } catch (err) {
      // Same jobId already queued: BullMQ semantics return the existing job
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && merged.jobId) {
        const existing = await prisma.queueJob.findUnique({
          where: { queue_jobKey: { queue: this.name, jobKey: merged.jobId } },
        });
        if (existing) return new Job(this.name, existing.id, existing);
      }
      throw err;
    }
    bus.emit(`added:${this.name}`);
    return new Job(this.name, row.id, row);
  }

  /** Repeats a job every `every` ms; one job per time slot, deduplicated across restarts. */
  async upsertJobScheduler(
    schedulerId: string,
    repeat: { every: number },
    template: { name?: NameType; data?: DataType; opts?: JobsOptions },
  ): Promise<void> {
    const existing = this.schedulers.get(schedulerId);
    if (existing) clearInterval(existing);
    const enqueue = () => {
      const slot = Math.floor(Date.now() / repeat.every);
      void this.add((template.name ?? schedulerId) as NameType, (template.data ?? {}) as DataType, {
        ...template.opts,
        jobId: `repeat:${schedulerId}:${slot}`,
        removeOnComplete: template.opts?.removeOnComplete ?? 100,
        removeOnFail: template.opts?.removeOnFail ?? 100,
      }).catch(() => {});
    };
    enqueue();
    const timer = setInterval(enqueue, repeat.every);
    timer.unref?.();
    this.schedulers.set(schedulerId, timer);
  }

  async close(): Promise<void> {
    for (const t of this.schedulers.values()) clearInterval(t);
    this.schedulers.clear();
  }
}

type Processor<D, R> = (job: Job<D, R>, token?: string) => Promise<R>;
type WorkerEvent = 'completed' | 'failed' | 'error' | 'active';

export class Worker<DataType = any, ResultType = any, NameType extends string = string> {
  private readonly emitter = new EventEmitter();
  private readonly concurrency: number;
  private readonly pollIntervalMs: number;
  private running = 0;
  private closed = false;
  private pumping = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly wake = () => void this.pump();
  private lastPrune = 0;

  constructor(
    readonly name: string,
    private readonly processor: Processor<DataType, ResultType>,
    opts: WorkerOptions = {},
  ) {
    this.concurrency = Math.max(1, opts.concurrency ?? 1);
    this.pollIntervalMs = opts.pollIntervalMs ?? 1000;
    bus.on(`added:${name}`, this.wake);
    void this.recoverStalled().finally(() => this.schedule(0));
  }

  on(event: 'failed', listener: (job: Job<DataType, ResultType, NameType> | undefined, err: Error) => void): this;
  on(event: 'completed', listener: (job: Job<DataType, ResultType, NameType>, result: ResultType) => void): this;
  on(event: 'error', listener: (err: Error) => void): this;
  on(event: WorkerEvent, listener: (...args: any[]) => void): this;
  on(event: WorkerEvent, listener: (...args: any[]) => void): this {
    this.emitter.on(event, listener);
    return this;
  }

  async close(): Promise<void> {
    this.closed = true;
    bus.off(`added:${this.name}`, this.wake);
    if (this.timer) clearTimeout(this.timer);
    const started = Date.now();
    while (this.running > 0 && Date.now() - started < 30_000) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  private schedule(ms: number): void {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.pump(), ms);
    this.timer.unref?.();
  }

  /** Jobs left 'active' by a crash or restart go back to waiting. */
  private async recoverStalled(): Promise<void> {
    try {
      await getRawPrismaClient().queueJob.updateMany({
        where: { queue: this.name, status: 'active', OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] },
        data: { status: 'waiting', lockToken: null, lockedUntil: null },
      });
    } catch (err) {
      this.emitter.emit('error', err as Error);
    }
  }

  private async pump(): Promise<void> {
    if (this.closed || this.pumping) return;
    this.pumping = true;
    try {
      while (!this.closed && this.running < this.concurrency) {
        const claimed = await this.claim(this.concurrency - this.running);
        if (claimed.length === 0) break;
        for (const row of claimed) {
          this.running++;
          void this.run(row).finally(() => {
            this.running--;
            void this.pump();
          });
        }
      }
      await this.maybePrune();
    } catch (err) {
      if (this.emitter.listenerCount('error') > 0) this.emitter.emit('error', err as Error);
    } finally {
      this.pumping = false;
      this.schedule(this.pollIntervalMs);
    }
  }

  private async claim(max: number): Promise<QueueJobRow[]> {
    const prisma = getRawPrismaClient();
    const token = randomUUID();
    const lockedUntil = new Date(Date.now() + LOCK_MS);
    const claimed = await prisma.$executeRaw`
      UPDATE QueueJob
      SET status = 'active', lockToken = ${token}, lockedUntil = ${lockedUntil}
      WHERE queue = ${this.name}
        AND status IN ('waiting', 'delayed')
        AND runAt <= ${new Date()}
      ORDER BY priority DESC, runAt ASC
      LIMIT ${max}
    `;
    if (claimed === 0) return [];
    return prisma.queueJob.findMany({ where: { lockToken: token }, orderBy: { runAt: 'asc' } });
  }

  private async run(row: QueueJobRow): Promise<void> {
    const prisma = getRawPrismaClient();
    const job = new Job<DataType, ResultType, NameType>(this.name, row.id, row);
    const token = randomUUID();
    let delayed = false;
    const onDelayed = () => {
      delayed = true;
    };
    bus.once(`delayed:${row.id}`, onDelayed);
    try {
      this.emitter.emit('active', job);
      const result = await this.processor(job, token);
      job.returnvalue = result;
      const remove = job.opts.removeOnComplete === true;
      if (remove) {
        await prisma.queueJob.delete({ where: { id: row.id } }).catch(() => {});
      } else {
        await prisma.queueJob.update({
          where: { id: row.id },
          data: {
            status: 'completed',
            result: (result === undefined ? Prisma.JsonNull : result) as Prisma.InputJsonValue,
            finishedAt: new Date(),
            lockToken: null,
            lockedUntil: null,
          },
        });
      }
      bus.emit(`finished:${row.id}`, 'completed', result);
      this.emitter.emit('completed', job, result);
    } catch (rawErr) {
      const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
      if (err instanceof DelayedError || delayed) return; // rescheduled via moveToDelayed

      job.attemptsMade = row.attemptsMade + 1;
      job.failedReason = err.message;
      const maxAttempts = Math.max(1, job.opts.attempts ?? 1);
      const retry = !(err instanceof UnrecoverableError) && job.attemptsMade < maxAttempts;
      if (retry) {
        await prisma.queueJob.update({
          where: { id: row.id },
          data: {
            status: 'delayed',
            attemptsMade: job.attemptsMade,
            failedReason: err.message,
            runAt: new Date(Date.now() + backoffDelay(job.opts.backoff, job.attemptsMade)),
            lockToken: null,
            lockedUntil: null,
          },
        });
      } else {
        if (job.opts.removeOnFail === true) {
          await prisma.queueJob.delete({ where: { id: row.id } }).catch(() => {});
        } else {
          await prisma.queueJob.update({
            where: { id: row.id },
            data: {
              status: 'failed',
              attemptsMade: job.attemptsMade,
              failedReason: err.message,
              finishedAt: new Date(),
              lockToken: null,
              lockedUntil: null,
            },
          });
        }
        bus.emit(`finished:${row.id}`, 'failed', err.message);
      }
      this.emitter.emit('failed', job, err);
    } finally {
      bus.off(`delayed:${row.id}`, onDelayed);
    }
  }

  /** Keeps only the newest finished jobs per queue (BullMQ removeOnComplete/removeOnFail counts). */
  private async maybePrune(): Promise<void> {
    if (Date.now() - this.lastPrune < 10 * 60 * 1000) return;
    this.lastPrune = Date.now();
    const prisma = getRawPrismaClient();
    for (const status of ['completed', 'failed'] as const) {
      const cutoff = await prisma.queueJob.findMany({
        where: { queue: this.name, status },
        orderBy: { finishedAt: 'desc' },
        skip: DEFAULT_KEEP,
        take: 1,
        select: { finishedAt: true },
      });
      const before = cutoff[0]?.finishedAt;
      if (before) {
        await prisma.queueJob.deleteMany({ where: { queue: this.name, status, finishedAt: { lte: before } } });
      }
    }
  }
}

function backoffDelay(backoff: JobsOptions['backoff'], attemptsMade: number): number {
  if (backoff === undefined) return 0;
  if (typeof backoff === 'number') return backoff;
  const base = backoff.delay ?? 1000;
  return backoff.type === 'exponential' ? base * 2 ** Math.max(0, attemptsMade - 1) : base;
}
