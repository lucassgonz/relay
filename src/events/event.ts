export type EventStatus = 'queued' | 'delivered' | 'ignored' | 'failed' | 'dead';

/** An inbound webhook after verification, normalised into one shape for every source. */
export interface RelayEvent {
  id: string;
  source: string;
  /** The provider's own event id. (source, externalId) is unique, which makes ingestion idempotent. */
  externalId: string;
  type: string;
  payload: Record<string, unknown>;
  status: EventStatus;
  attempts: number;
  lastError: string | null;
  receivedAt: Date;
  updatedAt: Date;
}

export interface NewEvent {
  source: string;
  externalId: string;
  type: string;
  payload: Record<string, unknown>;
}

export interface EventFilter {
  status?: EventStatus;
  source?: string;
  limit?: number;
}
