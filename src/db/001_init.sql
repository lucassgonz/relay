CREATE TABLE IF NOT EXISTS events (
  id           uuid PRIMARY KEY,
  source       text        NOT NULL,
  external_id  text        NOT NULL,
  type         text        NOT NULL,
  payload      jsonb       NOT NULL,
  status       text        NOT NULL DEFAULT 'queued'
               CHECK (status IN ('queued', 'delivered', 'ignored', 'failed', 'dead')),
  attempts     integer     NOT NULL DEFAULT 0,
  last_error   text,
  received_at  timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- Providers retry webhooks; this constraint is what makes ingestion idempotent.
  UNIQUE (source, external_id)
);

CREATE INDEX IF NOT EXISTS events_status_received_idx ON events (status, received_at DESC);
