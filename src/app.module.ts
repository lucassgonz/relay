import { DynamicModule, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { Pool } from 'pg';
import { AdminController } from './admin/admin.controller';
import { ScopeGuard, TokenController } from './auth/auth';
import { AppConfig, CONFIG } from './config';
import { DeliveryProcessor } from './delivery/delivery.processor';
import { FetchFn, HubSpotClient } from './delivery/hubspot.client';
import { EVENT_STORE, EventStore, InMemoryEventStore, PostgresEventStore } from './events/event-store';
import { Metrics } from './observability/metrics';
import { OpsController } from './observability/ops.controller';
import { BullMqQueue } from './queue/bullmq-queue';
import { InMemoryQueue } from './queue/in-memory-queue';
import { JOB_QUEUE, JobQueue } from './queue/job-queue';
import { WebhooksController } from './webhooks/webhooks.controller';

export interface Adapters {
  store: EventStore;
  queue: JobQueue;
  metrics: Metrics;
  processor: DeliveryProcessor;
}

/**
 * Composition root. `memory` wires everything in-process (no Redis, no Postgres) so
 * the full HTTP flow can be tested and demoed with one command. `production` wires
 * Postgres + BullMQ, with delivery running in the separate worker process.
 */
export function buildAdapters(config: AppConfig, fetchFn: FetchFn = fetch): Adapters {
  const metrics = new Metrics(config.DRIVER === 'production');
  const store =
    config.DRIVER === 'production'
      ? new PostgresEventStore(new Pool({ connectionString: config.DATABASE_URL }))
      : new InMemoryEventStore();
  const hubspot = new HubSpotClient(config.HUBSPOT_BASE_URL, config.HUBSPOT_TOKEN, fetchFn);
  const processor = new DeliveryProcessor(store, hubspot, metrics);

  let queue: JobQueue;
  if (config.DRIVER === 'production') {
    queue = new BullMqQueue(config.REDIS_URL, config.MAX_ATTEMPTS);
  } else {
    const memory = new InMemoryQueue(config.MAX_ATTEMPTS);
    memory.setProcessor(processor.process);
    queue = memory;
  }
  return { store, queue, metrics, processor };
}

@Module({})
export class AppModule {
  static forRoot(config: AppConfig, adapters: Adapters): DynamicModule {
    return {
      module: AppModule,
      imports: [JwtModule.register({ secret: config.JWT_SECRET })],
      controllers: [WebhooksController, TokenController, AdminController, OpsController],
      providers: [
        ScopeGuard,
        { provide: CONFIG, useValue: config },
        { provide: EVENT_STORE, useValue: adapters.store },
        { provide: JOB_QUEUE, useValue: adapters.queue },
        { provide: Metrics, useValue: adapters.metrics },
      ],
    };
  }
}
