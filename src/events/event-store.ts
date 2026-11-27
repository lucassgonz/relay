import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { EventFilter, EventStatus, NewEvent, RelayEvent } from './event';

/**
 * Port for event persistence. The service only knows this interface, so tests run
 * against the in-memory adapter and production runs against Postgres.
 */
export interface EventStore {
  /** Inserts the event, or returns the existing one when (source, externalId) was already seen. */
  insertIfAbsent(event: NewEvent): Promise<{ event: RelayEvent; created: boolean }>;
  get(id: string): Promise<RelayEvent | null>;
  list(filter: EventFilter): Promise<RelayEvent[]>;
  markAttempt(id: string, status: EventStatus, error: string | null): Promise<void>;
  resetForReplay(id: string): Promise<void>;
}

export const EVENT_STORE = Symbol('EVENT_STORE');

export class InMemoryEventStore implements EventStore {
  private readonly rows = new Map<string, RelayEvent>();

  async insertIfAbsent(input: NewEvent) {
    const existing = [...this.rows.values()].find(
      (e) => e.source === input.source && e.externalId === input.externalId,
    );
    if (existing) return { event: existing, created: false };
    const now = new Date();
    const event: RelayEvent = {
      ...input,
      id: randomUUID(),
      status: 'queued',
      attempts: 0,
      lastError: null,
      receivedAt: now,
      updatedAt: now,
    };
    this.rows.set(event.id, event);
    return { event, created: true };
  }

  async get(id: string) {
    return this.rows.get(id) ?? null;
  }

  async list({ status, source, limit = 50 }: EventFilter) {
    return [...this.rows.values()]
      .filter((e) => (!status || e.status === status) && (!source || e.source === source))
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .slice(0, limit);
  }

  async markAttempt(id: string, status: EventStatus, error: string | null) {
    const e = this.rows.get(id);
    if (!e) return;
    e.attempts += 1;
    e.status = status;
    e.lastError = error;
    e.updatedAt = new Date();
  }

  async resetForReplay(id: string) {
    const e = this.rows.get(id);
    if (!e) return;
    e.status = 'queued';
    e.attempts = 0;
    e.lastError = null;
    e.updatedAt = new Date();
  }
}

type Row = {
  id: string;
  source: string;
  external_id: string;
  type: string;
  payload: Record<string, unknown>;
  status: EventStatus;
  attempts: number;
  last_error: string | null;
  received_at: Date;
  updated_at: Date;
};

const toEvent = (r: Row): RelayEvent => ({
  id: r.id,
  source: r.source,
  externalId: r.external_id,
  type: r.type,
  payload: r.payload,
  status: r.status,
  attempts: r.attempts,
  lastError: r.last_error,
  receivedAt: r.received_at,
  updatedAt: r.updated_at,
});

export class PostgresEventStore implements EventStore {
  constructor(private readonly pool: Pool) {}

  async insertIfAbsent(input: NewEvent) {
    // ON CONFLICT DO NOTHING + a follow-up SELECT is race-safe: two concurrent
    // deliveries of the same webhook end up with exactly one row.
    const inserted = await this.pool.query<Row>(
      `INSERT INTO events (id, source, external_id, type, payload)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (source, external_id) DO NOTHING
       RETURNING *`,
      [randomUUID(), input.source, input.externalId, input.type, input.payload],
    );
    if (inserted.rows[0]) return { event: toEvent(inserted.rows[0]), created: true };
    const existing = await this.pool.query<Row>(
      'SELECT * FROM events WHERE source = $1 AND external_id = $2',
      [input.source, input.externalId],
    );
    return { event: toEvent(existing.rows[0]!), created: false };
  }

  async get(id: string) {
    const r = await this.pool.query<Row>('SELECT * FROM events WHERE id = $1', [id]);
    return r.rows[0] ? toEvent(r.rows[0]) : null;
  }

  async list({ status, source, limit = 50 }: EventFilter) {
    const r = await this.pool.query<Row>(
      `SELECT * FROM events
       WHERE ($1::text IS NULL OR status = $1) AND ($2::text IS NULL OR source = $2)
       ORDER BY received_at DESC LIMIT $3`,
      [status ?? null, source ?? null, Math.min(limit, 200)],
    );
    return r.rows.map(toEvent);
  }

  async markAttempt(id: string, status: EventStatus, error: string | null) {
    await this.pool.query(
      `UPDATE events SET attempts = attempts + 1, status = $2, last_error = $3, updated_at = now()
       WHERE id = $1`,
      [id, status, error],
    );
  }

  async resetForReplay(id: string) {
    await this.pool.query(
      `UPDATE events SET status = 'queued', attempts = 0, last_error = NULL, updated_at = now()
       WHERE id = $1`,
      [id],
    );
  }
}
