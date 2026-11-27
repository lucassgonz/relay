import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { RequireScope, ScopeGuard } from '../auth/auth';
import { EVENT_STORE, EventStore } from '../events/event-store';
import { JOB_QUEUE, JobQueue } from '../queue/job-queue';

const listQuery = z.object({
  status: z.enum(['queued', 'delivered', 'ignored', 'failed', 'dead']).optional(),
  source: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Operator API: see what failed and replay it after fixing the cause. */
@Controller('admin/events')
@UseGuards(ScopeGuard)
export class AdminController {
  constructor(
    @Inject(EVENT_STORE) private readonly store: EventStore,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
  ) {}

  @Get()
  @RequireScope('events:read')
  async list(@Query() query: Record<string, string>) {
    const parsed = listQuery.safeParse(query);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return { data: await this.store.list(parsed.data) };
  }

  @Get(':id')
  @RequireScope('events:read')
  async get(@Param('id') id: string) {
    const event = await this.store.get(id);
    if (!event) throw new NotFoundException();
    return event;
  }

  @Post(':id/replay')
  @HttpCode(202)
  @RequireScope('events:replay')
  async replay(@Param('id') id: string) {
    const event = await this.store.get(id);
    if (!event) throw new NotFoundException();
    if (event.status !== 'dead' && event.status !== 'failed') {
      throw new BadRequestException(`only failed or dead events can be replayed (status: ${event.status})`);
    }
    await this.store.resetForReplay(id);
    await this.queue.enqueue(id);
    return { id, status: 'queued' };
  }
}
