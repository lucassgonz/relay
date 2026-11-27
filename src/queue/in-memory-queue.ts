import { JobQueue, ProcessFn } from './job-queue';

/**
 * Runs jobs in-process with immediate retries. Used for local development and tests,
 * where spinning up Redis would only slow things down. `drain()` lets tests wait
 * until every queued job has settled.
 */
export class InMemoryQueue implements JobQueue {
  private pending = new Set<Promise<void>>();
  private processor: ProcessFn | null = null;

  constructor(private readonly maxAttempts: number) {}

  setProcessor(fn: ProcessFn) {
    this.processor = fn;
  }

  async enqueue(eventId: string) {
    const run = (async () => {
      if (!this.processor) return;
      for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
        const outcome = await this.processor(eventId, attempt, this.maxAttempts);
        if (outcome !== 'retry') return;
      }
    })();
    this.pending.add(run);
    void run.finally(() => this.pending.delete(run));
  }

  async drain() {
    while (this.pending.size) await Promise.all([...this.pending]);
  }

  async close() {
    await this.drain();
  }
}
