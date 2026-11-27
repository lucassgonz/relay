# Relay

A webhook gateway that sits between Stripe and HubSpot. It verifies each webhook, stores it once, answers in milliseconds, and delivers it to the CRM from a background worker with retries, a dead-letter state and a replay API.

I built it because most integration bugs I've fixed in production came from the same few mistakes: unverified webhooks, duplicate events creating duplicate records, slow handlers timing out so the provider retried, and failures nobody could see or re-run. Relay handles each of those on purpose.

![CI](https://github.com/lucassgonz/relay/actions/workflows/ci.yml/badge.svg)

## How it works

```mermaid
flowchart LR
  S[Stripe] -- signed webhook --> A[API<br/>NestJS]
  A -- verify HMAC + timestamp --> A
  A -- INSERT ... ON CONFLICT DO NOTHING --> P[(Postgres)]
  A -- enqueue --> R[(Redis / BullMQ)]
  A -- 202 Accepted --> S
  R --> W1[Worker] & W2[Worker]
  W1 & W2 -- upsert contact by email --> H[HubSpot CRM]
  W1 & W2 -- status, attempts, last_error --> P
  O[Operator] -- OAuth2 token + /admin/events/:id/replay --> A
  M[Prometheus] -- /metrics --> A & W1 & W2
```

1. **Verify.** `POST /webhooks/stripe` checks the `Stripe-Signature` HMAC over the raw body bytes, with a 5-minute timestamp window against replay attacks and a constant-time compare.
2. **Deduplicate.** Events are stored with a unique `(source, external_id)` key. When Stripe retries a webhook, the duplicate is acknowledged and dropped.
3. **Acknowledge fast.** The endpoint only persists and enqueues, then returns `202`. CRM latency never reaches the provider.
4. **Deliver.** Workers map the Stripe event to a HubSpot contact upsert (`customer.*`, `invoice.paid`, `invoice.payment_failed`). Upserting by email keeps redelivery idempotent.
5. **Retry or give up.** 429, 5xx and network errors retry with exponential backoff (2s, 4s, 8s...). A 4xx or bad payload goes straight to `dead`, since retrying cannot fix it.
6. **Recover.** Operators list `dead` events and replay them once the cause is fixed.

## Stack

| Area | Choice | Why |
|---|---|---|
| Language | TypeScript (strict, `noUncheckedIndexedAccess`) | Catches the "undefined field in a webhook payload" class of bugs at compile time |
| Framework | NestJS 11 | Dependency injection keeps controllers thin and makes adapters swappable |
| Queue | BullMQ on Redis | Retries, backoff and concurrency out of the box; workers scale apart from the API |
| Database | PostgreSQL (raw SQL with `pg`) | The unique constraint *is* the idempotency guarantee; no ORM needed for one table |
| Validation | Zod | Same library validates env config at boot and payloads at runtime |
| Auth | OAuth 2.0 client-credentials grant, JWT with scopes | Standard machine-to-machine auth; `events:read` and `events:replay` are separate scopes |
| Observability | Prometheus metrics, structured JSON logs | Counts accepted/duplicate/rejected webhooks and delivery outcomes, plus a latency histogram |
| Tests | Jest, Supertest | 30 tests: unit tests for signature, mapping and retry rules, plus an end-to-end HTTP suite |
| Delivery | Docker multi-stage build, Docker Compose, GitHub Actions | Non-root runtime image; CI runs typecheck, tests with coverage, build and image build |

## Design decisions

**Ports and adapters.** The webhook controller and the delivery processor depend on two interfaces, `EventStore` and `JobQueue`. Production wires Postgres and BullMQ; `DRIVER=memory` wires in-process versions. That is why the end-to-end tests exercise the real HTTP flow (signature, dedup, retries, dead-letter, replay, auth) with no Redis or Postgres running.

**The processor decides *whether* to retry; the queue decides *when*.** `DeliveryProcessor` returns `delivered | ignored | retry | dead` and never imports BullMQ. The BullMQ adapter turns `retry` into a thrown error (so BullMQ applies backoff) and `dead` into `UnrecoverableError` (so it stops).

**At-least-once delivery, made safe.** Queues can deliver a job twice. The processor skips events already `delivered`, and the CRM call is an upsert keyed by email, so a double delivery changes nothing.

**Mapping is a pure function.** `mapStripeEvent` has no I/O, so every rule in it is a two-line test.

**Fail fast on configuration.** Missing secrets crash the process at boot with the list of bad fields, instead of failing on the first webhook at 3 a.m.

## Run it

```bash
npm install
npm test                       # 30 tests, no external services needed

# Local demo with in-memory drivers
cp .env.example .env
npm run build && node --env-file=.env dist/main.js
node scripts/send-test-webhook.mjs   # sends a signed customer.created event

# Full topology: API + 2 workers + Postgres + Redis + Prometheus
docker compose up --build
```

### API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/webhooks/stripe` | Stripe signature | Ingest an event |
| POST | `/oauth/token` | client id + secret | Get a 15-minute JWT |
| GET | `/admin/events?status=dead` | `events:read` | List events |
| GET | `/admin/events/:id` | `events:read` | Inspect one event |
| POST | `/admin/events/:id/replay` | `events:replay` | Re-queue a failed or dead event |
| GET | `/health`, `/metrics` | none (internal) | Liveness and Prometheus |

## What I'd add next

- Outbound rate limiting per destination (HubSpot allows about 100 requests per 10 seconds)
- A second source (e.g. Calendly or Typeform) to prove the routing table generalises
- OpenTelemetry traces from webhook to CRM call
