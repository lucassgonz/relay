/** Port for the delivery queue. The webhook endpoint only enqueues; delivery happens in a worker. */
export interface JobQueue {
  enqueue(eventId: string): Promise<void>;
  close(): Promise<void>;
}

export const JOB_QUEUE = Symbol('JOB_QUEUE');
export const QUEUE_NAME = 'relay-deliveries';

/**
 * The outcome the processor reports for one attempt. Queue adapters translate it
 * into their own retry mechanics, so the delivery logic never imports BullMQ.
 */
export type AttemptOutcome = 'delivered' | 'ignored' | 'retry' | 'dead';

export type ProcessFn = (eventId: string, attempt: number, maxAttempts: number) => Promise<AttemptOutcome>;
