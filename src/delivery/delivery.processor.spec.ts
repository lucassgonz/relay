import { InMemoryEventStore } from '../events/event-store';
import { Metrics } from '../observability/metrics';
import { DeliveryProcessor } from './delivery.processor';
import { HubSpotClient } from './hubspot.client';

const customer = {
  source: 'stripe',
  externalId: 'evt_1',
  type: 'customer.created',
  payload: { data: { object: { id: 'cus_1', email: 'ana@acme.com', name: 'Ana' } } },
};

function setup(responses: Array<number | 'network'>) {
  const calls: unknown[] = [];
  const fetchFn = jest.fn(async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    const next = responses.shift() ?? 200;
    if (next === 'network') throw new Error('ECONNRESET');
    return new Response(next < 300 ? '{}' : 'boom', { status: next });
  }) as unknown as typeof fetch;
  const store = new InMemoryEventStore();
  const processor = new DeliveryProcessor(store, new HubSpotClient('https://crm.test', 'tok', fetchFn), new Metrics());
  return { store, processor, calls };
}

describe('DeliveryProcessor', () => {
  it('delivers and records the attempt', async () => {
    const { store, processor, calls } = setup([200]);
    const { event } = await store.insertIfAbsent(customer);
    await expect(processor.process(event.id, 1, 3)).resolves.toBe('delivered');
    expect(await store.get(event.id)).toMatchObject({ status: 'delivered', attempts: 1, lastError: null });
    expect(calls).toHaveLength(1);
  });

  it.each([429, 503, 'network' as const])('asks for a retry on %p', async (failure) => {
    const { store, processor } = setup([failure]);
    const { event } = await store.insertIfAbsent(customer);
    await expect(processor.process(event.id, 1, 3)).resolves.toBe('retry');
    expect((await store.get(event.id))?.status).toBe('failed');
  });

  it('gives up after the last attempt', async () => {
    const { store, processor } = setup([503]);
    const { event } = await store.insertIfAbsent(customer);
    await expect(processor.process(event.id, 3, 3)).resolves.toBe('dead');
    expect((await store.get(event.id))?.lastError).toContain('HTTP 503');
  });

  it('does not retry a 400: the payload will not get better', async () => {
    const { store, processor } = setup([400]);
    const { event } = await store.insertIfAbsent(customer);
    await expect(processor.process(event.id, 1, 5)).resolves.toBe('dead');
  });

  it('is a no-op for an already delivered event (at-least-once queues redeliver)', async () => {
    const { store, processor, calls } = setup([200, 200]);
    const { event } = await store.insertIfAbsent(customer);
    await processor.process(event.id, 1, 3);
    await processor.process(event.id, 1, 3);
    expect(calls).toHaveLength(1);
  });

  it('marks unmapped event types as ignored without calling the CRM', async () => {
    const { store, processor, calls } = setup([]);
    const { event } = await store.insertIfAbsent({ ...customer, externalId: 'evt_9', type: 'charge.refunded' });
    await expect(processor.process(event.id, 1, 3)).resolves.toBe('ignored');
    expect(calls).toHaveLength(0);
  });
});
