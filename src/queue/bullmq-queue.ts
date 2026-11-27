import { Queue, UnrecoverableError, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { JobQueue, ProcessFn, QUEUE_NAME } from './job-queue';

const connection = (url: string) => new IORedis(url, { maxRetriesPerRequest: null });

export class BullMqQueue implements JobQueue {
  private readonly queue: Queue;

  constructor(redisUrl: string, private readonly maxAttempts: number) {
    this.queue = new Queue(QUEUE_NAME, { connection: connection(redisUrl) });
  }

  async enqueue(eventId: string) {
    await this.queue.add(
      'deliver',
      { eventId },
      {
        // Duplicates are already stopped at ingestion by the (source, external_id)
        // unique key, so the queue does not need its own dedup id.
        attempts: this.maxAttempts,
        // 2s, 4s, 8s, 16s... gives a flaky CRM API time to recover.
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: 1_000,
        removeOnFail: 5_000,
      },
    );
  }

  async close() {
    await this.queue.close();
  }
}

/** Starts the worker process side. Kept separate so the API can scale apart from delivery. */
export function startBullMqWorker(redisUrl: string, maxAttempts: number, process: ProcessFn) {
  return new Worker<{ eventId: string }>(
    QUEUE_NAME,
    async (job) => {
      const attempt = job.attemptsMade + 1;
      const outcome = await process(job.data.eventId, attempt, maxAttempts);
      if (outcome === 'retry') throw new Error('retryable delivery failure');
      if (outcome === 'dead') throw new UnrecoverableError('delivery failed permanently');
      return outcome;
    },
    { connection: connection(redisUrl), concurrency: 10 },
  );
}
