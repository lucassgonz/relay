import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule, buildAdapters } from '../src/app.module';
import { loadConfig } from '../src/config';
import { InMemoryQueue } from '../src/queue/in-memory-queue';
import { signStripePayload } from '../src/webhooks/stripe-signature';

const env = {
  STRIPE_WEBHOOK_SECRET: 'whsec_e2e',
  JWT_SECRET: 'e2e-jwt-secret-0123456789',
  ADMIN_CLIENT_ID: 'ops-dashboard',
  ADMIN_CLIENT_SECRET: 'super-secret-value',
  HUBSPOT_BASE_URL: 'https://crm.test',
  MAX_ATTEMPTS: '3',
};

describe('relay (e2e, in-memory drivers)', () => {
  let app: INestApplication;
  let queue: InMemoryQueue;
  let crmStatus: number;
  const crmCalls: unknown[] = [];

  beforeAll(async () => {
    const config = loadConfig(env);
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      crmCalls.push(JSON.parse(String(init.body)));
      return new Response('{}', { status: crmStatus });
    }) as unknown as typeof fetch;
    const adapters = buildAdapters(config, fakeFetch);
    queue = adapters.queue as InMemoryQueue;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(config, adapters)] }).compile();
    app = moduleRef.createNestApplication({ rawBody: true, logger: false });
    await app.init();
  });

  afterAll(() => app.close());
  beforeEach(() => {
    crmStatus = 200;
    crmCalls.length = 0;
  });

  const send = (event: object) => {
    const raw = JSON.stringify(event);
    return request(app.getHttpServer())
      .post('/webhooks/stripe')
      .set('content-type', 'application/json')
      .set('stripe-signature', signStripePayload(raw, env.STRIPE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000)))
      .send(raw);
  };

  const token = async (scope?: string) => {
    const res = await request(app.getHttpServer())
      .post('/oauth/token')
      .type('form')
      .send({ grant_type: 'client_credentials', client_id: env.ADMIN_CLIENT_ID, client_secret: env.ADMIN_CLIENT_SECRET, scope });
    return res.body.access_token as string;
  };

  const customer = (id: string, email = 'ana@acme.com') => ({
    id,
    type: 'customer.created',
    data: { object: { id: 'cus_1', email, name: 'Ana Souza' } },
  });

  it('accepts a signed webhook, then delivers it to the CRM', async () => {
    const res = await send(customer('evt_a')).expect(202);
    expect(res.body.duplicate).toBe(false);
    await queue.drain();
    expect(crmCalls).toEqual([
      { inputs: [expect.objectContaining({ idProperty: 'email', id: 'ana@acme.com' })] },
    ]);
  });

  it('deduplicates provider retries of the same event', async () => {
    await send(customer('evt_b')).expect(202);
    const again = await send(customer('evt_b')).expect(202);
    expect(again.body.duplicate).toBe(true);
    await queue.drain();
    expect(crmCalls).toHaveLength(1);
  });

  it('rejects unsigned and forged requests', async () => {
    await request(app.getHttpServer()).post('/webhooks/stripe').send(customer('evt_c')).expect(401);
    await request(app.getHttpServer())
      .post('/webhooks/stripe')
      .set('content-type', 'application/json')
      .set('stripe-signature', `t=${Math.floor(Date.now() / 1000)},v1=${'a'.repeat(64)}`)
      .send(JSON.stringify(customer('evt_c')))
      .expect(401);
  });

  it('dead-letters after retries are exhausted, and an operator can replay it', async () => {
    crmStatus = 503;
    const { body } = await send(customer('evt_d', 'bia@acme.com')).expect(202);
    await queue.drain();
    expect(crmCalls).toHaveLength(3);

    const auth = { authorization: `Bearer ${await token()}` };
    const dead = await request(app.getHttpServer()).get('/admin/events?status=dead').set(auth).expect(200);
    expect(dead.body.data.map((e: { id: string }) => e.id)).toContain(body.id);

    crmStatus = 200;
    await request(app.getHttpServer()).post(`/admin/events/${body.id}/replay`).set(auth).expect(202);
    await queue.drain();
    const after = await request(app.getHttpServer()).get(`/admin/events/${body.id}`).set(auth).expect(200);
    expect(after.body).toMatchObject({ status: 'delivered', attempts: 1 });
  });

  it('protects the admin API with scoped tokens', async () => {
    await request(app.getHttpServer()).get('/admin/events').expect(401);
    const readOnly = await token('events:read');
    await request(app.getHttpServer()).get('/admin/events').set('authorization', `Bearer ${readOnly}`).expect(200);
    await request(app.getHttpServer())
      .post('/admin/events/whatever/replay')
      .set('authorization', `Bearer ${readOnly}`)
      .expect(403);
  });

  it('rejects bad client credentials', async () => {
    await request(app.getHttpServer())
      .post('/oauth/token')
      .type('form')
      .send({ grant_type: 'client_credentials', client_id: env.ADMIN_CLIENT_ID, client_secret: 'wrong-secret-value' })
      .expect(401);
  });

  it('exposes Prometheus metrics', async () => {
    const res = await request(app.getHttpServer()).get('/metrics').expect(200);
    expect(res.text).toContain('relay_webhooks_received_total{source="stripe",result="accepted"}');
    expect(res.text).toContain('relay_delivery_attempts_total{outcome="retry"} 2');
  });
});
