import { Logger } from '@nestjs/common';
import { EventStore } from '../events/event-store';
import { Metrics } from '../observability/metrics';
import { AttemptOutcome } from '../queue/job-queue';
import { PermanentError } from './errors';
import { HubSpotClient } from './hubspot.client';
import { mapStripeEvent } from './stripe-to-hubspot';

/**
 * Delivers one event to its destination and records the result.
 * Decides *whether* to retry; the queue adapter decides *when*.
 */
export class DeliveryProcessor {
  private readonly log = new Logger(DeliveryProcessor.name);

  constructor(
    private readonly store: EventStore,
    private readonly hubspot: HubSpotClient,
    private readonly metrics: Metrics,
  ) {}

  process = async (eventId: string, attempt: number, maxAttempts: number): Promise<AttemptOutcome> => {
    const event = await this.store.get(eventId);
    if (!event) {
      this.log.warn(`event ${eventId} not found, dropping job`);
      return 'dead';
    }
    if (event.status === 'delivered' || event.status === 'ignored') return event.status;

    const outcome = await this.attempt(event.source, event.type, event.payload, attempt, maxAttempts);
    await this.store.markAttempt(eventId, outcome.status, outcome.error);
    this.metrics.deliveryAttempts.inc({ outcome: outcome.result });
    this.log.log(
      JSON.stringify({ msg: 'delivery attempt', eventId, type: event.type, attempt, outcome: outcome.result, error: outcome.error }),
    );
    return outcome.result;
  };

  private async attempt(source: string, type: string, payload: Record<string, unknown>, attempt: number, max: number) {
    const end = this.metrics.deliveryDuration.startTimer();
    try {
      if (source !== 'stripe') throw new PermanentError(`no route for source "${source}"`);
      const change = mapStripeEvent(type, payload);
      if (!change) return { result: 'ignored', status: 'ignored', error: null } as const;
      await this.hubspot.upsertContact(change);
      return { result: 'delivered', status: 'delivered', error: null } as const;
    } catch (err) {
      const message = (err as Error).message;
      const permanent = err instanceof PermanentError;
      if (permanent || attempt >= max) return { result: 'dead', status: 'dead', error: message } as const;
      return { result: 'retry', status: 'failed', error: message } as const;
    } finally {
      end();
    }
  }
}
