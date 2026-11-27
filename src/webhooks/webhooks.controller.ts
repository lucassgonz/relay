import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { AppConfig, CONFIG } from '../config';
import { EVENT_STORE, EventStore } from '../events/event-store';
import { Metrics } from '../observability/metrics';
import { JOB_QUEUE, JobQueue } from '../queue/job-queue';
import { SignatureError, verifyStripeSignature } from './stripe-signature';

const stripeEvent = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});

@Controller('webhooks')
export class WebhooksController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(EVENT_STORE) private readonly store: EventStore,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly metrics: Metrics,
  ) {}

  /**
   * Answers in milliseconds: verify, persist, enqueue, return 202.
   * Slow CRM calls happen in the worker, so the provider never times out and retries.
   */
  @Post(':source')
  @HttpCode(202)
  async receive(
    @Param('source') source: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ) {
    if (source !== 'stripe') throw new NotFoundException(`unknown source "${source}"`);
    if (!req.rawBody) throw new BadRequestException('empty body');

    try {
      verifyStripeSignature(
        req.rawBody,
        signature,
        this.config.STRIPE_WEBHOOK_SECRET,
        this.config.SIGNATURE_TOLERANCE_SECONDS,
      );
    } catch (err) {
      if (err instanceof SignatureError) {
        this.metrics.webhooksReceived.inc({ source, result: 'rejected' });
        throw new UnauthorizedException(err.message);
      }
      throw err;
    }

    const parsed = stripeEvent.safeParse(req.body);
    if (!parsed.success) {
      this.metrics.webhooksReceived.inc({ source, result: 'rejected' });
      throw new BadRequestException('payload is not a Stripe event');
    }

    const { event, created } = await this.store.insertIfAbsent({
      source,
      externalId: parsed.data.id,
      type: parsed.data.type,
      payload: req.body as Record<string, unknown>,
    });

    if (created) await this.queue.enqueue(event.id);
    this.metrics.webhooksReceived.inc({ source, result: created ? 'accepted' : 'duplicate' });
    return { id: event.id, duplicate: !created };
  }
}
