import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/** One registry per process, so tests can create isolated instances. */
export class Metrics {
  readonly registry = new Registry();

  readonly webhooksReceived = new Counter({
    name: 'relay_webhooks_received_total',
    help: 'Inbound webhooks by source and result (accepted, duplicate, rejected)',
    labelNames: ['source', 'result'] as const,
    registers: [this.registry],
  });

  readonly deliveryAttempts = new Counter({
    name: 'relay_delivery_attempts_total',
    help: 'Delivery attempts by outcome (delivered, ignored, retry, dead)',
    labelNames: ['outcome'] as const,
    registers: [this.registry],
  });

  readonly deliveryDuration = new Histogram({
    name: 'relay_delivery_duration_seconds',
    help: 'Time spent calling the destination API',
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });

  constructor(withDefaults = false) {
    if (withDefaults) collectDefaultMetrics({ register: this.registry });
  }
}
