import { Controller, Get, Header } from '@nestjs/common';
import { Metrics } from './metrics';

@Controller()
export class OpsController {
  constructor(private readonly metrics: Metrics) {}

  @Get('health')
  health() {
    return { status: 'ok' };
  }

  /** Prometheus scrape endpoint. In production, expose it only on the internal network. */
  @Get('metrics')
  @Header('content-type', 'text/plain; version=0.0.4')
  async scrape() {
    return this.metrics.registry.metrics();
  }
}
