import { Queue, UnrecoverableError, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../config/env';
import { logger } from '../config/logger';

export type JobName = 'index' | 'scan';
export interface JobPayloads {
  index: { indexId: string };
  scan: { scanId: string };
}
type Processor = (name: JobName, data: any, attempt: number) => Promise<void>;
type FailureHandler = (name: JobName, data: any, err: Error) => Promise<void>;

const ATTEMPTS = 3;
const BACKOFF_MS = env.isTest ? 10 : 5000;

/** Errors that must not be retried (validation, auth, cancellation). */
export class PermanentJobError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

interface JobQueue {
  add<N extends JobName>(name: N, data: JobPayloads[N], jobId: string): Promise<void>;
  start(processor: Processor, onFinalFailure: FailureHandler): void;
  close(): Promise<void>;
  drain(): Promise<void>;
  mode: 'bullmq' | 'inline';
}

class BullQueue implements JobQueue {
  mode = 'bullmq' as const;
  private connection = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null });
  private queue = new Queue('codemind-jobs', { connection: this.connection });
  private worker?: Worker;

  async add<N extends JobName>(name: N, data: JobPayloads[N], jobId: string) {
    await this.queue.add(name, data, {
      jobId, // idempotency: duplicate job ids are ignored by BullMQ
      attempts: ATTEMPTS,
      backoff: { type: 'exponential', delay: BACKOFF_MS },
      removeOnComplete: { count: 1000 },
      removeOnFail: false, // failed jobs are retained as the dead-letter set for inspection
    });
  }

  start(processor: Processor, onFinalFailure: FailureHandler) {
    this.worker = new Worker(
      'codemind-jobs',
      async (job: Job) => {
        try {
          await processor(job.name as JobName, job.data, job.attemptsMade + 1);
        } catch (err) {
          // UnrecoverableError makes BullMQ skip remaining retries.
          if (err instanceof PermanentJobError) throw Object.assign(new UnrecoverableError(err.message), { code: err.code });
          throw err;
        }
      },
      { connection: this.connection, concurrency: env.INDEX_CONCURRENCY, lockDuration: 120_000 },
    );
    this.worker.on('failed', async (job, err) => {
      if (!job) return;
      const final = err instanceof UnrecoverableError || job.attemptsMade >= ATTEMPTS;
      logger.error({ jobId: job.id, name: job.name, attempt: job.attemptsMade, err: err.message }, final ? 'job failed permanently' : 'job attempt failed');
      if (final) await onFinalFailure(job.name as JobName, job.data, err);
    });
  }

  async close() {
    await this.worker?.close();
    await this.queue.close();
    this.connection.disconnect();
  }

  async drain() {
    /* no-op: BullMQ processes asynchronously */
  }
}

/** In-process queue for local development and tests when Redis is not configured. Same semantics, single process. */
class InlineQueue implements JobQueue {
  mode = 'inline' as const;
  private processor?: Processor;
  private onFail?: FailureHandler;
  private active = new Set<string>();
  private pending = new Set<Promise<void>>();
  private running = 0;
  private waiters: (() => void)[] = [];

  async add<N extends JobName>(name: N, data: JobPayloads[N], jobId: string) {
    if (this.active.has(jobId)) return;
    this.active.add(jobId);
    const p = this.run(name, data).finally(() => {
      this.active.delete(jobId);
      this.pending.delete(p);
    });
    this.pending.add(p);
  }

  private async slot() {
    if (this.running < env.INDEX_CONCURRENCY) {
      this.running++;
      return;
    }
    await new Promise<void>((r) => this.waiters.push(r));
    this.running++;
  }

  private release() {
    this.running--;
    this.waiters.shift()?.();
  }

  private async run(name: JobName, data: any) {
    await new Promise((r) => setImmediate(r));
    await this.slot();
    try {
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        try {
          await this.processor!(name, data, attempt);
          return;
        } catch (err) {
          const final = err instanceof PermanentJobError || attempt === ATTEMPTS;
          logger.error({ name, attempt, err: (err as Error).message }, final ? 'job failed permanently' : 'job attempt failed');
          if (final) {
            await this.onFail?.(name, data, err as Error);
            return;
          }
          await new Promise((r) => setTimeout(r, BACKOFF_MS * 2 ** (attempt - 1)));
        }
      }
    } finally {
      this.release();
    }
  }

  start(processor: Processor, onFinalFailure: FailureHandler) {
    this.processor = processor;
    this.onFail = onFinalFailure;
  }

  async close() {
    await this.drain();
  }

  async drain() {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }
}

export const jobQueue: JobQueue = env.REDIS_URL ? new BullQueue() : new InlineQueue();
if (jobQueue.mode === 'inline' && env.isProd) {
  throw new Error('REDIS_URL is required in production (the inline queue is for development only)');
}
