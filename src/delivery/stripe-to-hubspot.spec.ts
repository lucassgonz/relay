import { PermanentError } from './errors';
import { mapStripeEvent } from './stripe-to-hubspot';

const wrap = (object: Record<string, unknown>) => ({ data: { object } });

describe('mapStripeEvent', () => {
  it('maps a new customer to a contact upsert, splitting the name', () => {
    const change = mapStripeEvent(
      'customer.created',
      wrap({ id: 'cus_1', email: 'ana@acme.com', name: 'Ana Maria Souza', phone: '+5585999990000' }),
    );
    expect(change).toEqual({
      email: 'ana@acme.com',
      properties: {
        firstname: 'Ana',
        lastname: 'Maria Souza',
        phone: '+5585999990000',
        stripe_customer_id: 'cus_1',
      },
    });
  });

  it('marks the contact as a customer when an invoice is paid', () => {
    const change = mapStripeEvent(
      'invoice.paid',
      wrap({ customer_email: 'ana@acme.com', amount_paid: 129900, currency: 'brl', status_transitions: { paid_at: 1_800_000_000 } }),
    );
    expect(change?.properties).toMatchObject({
      lifecyclestage: 'customer',
      last_payment_amount: '1299.00',
      last_payment_currency: 'BRL',
      last_payment_date: '2027-01-15',
    });
  });

  it('flags failed payments', () => {
    expect(mapStripeEvent('invoice.payment_failed', wrap({ customer_email: 'a@b.co' }))?.properties).toEqual({
      payment_status: 'past_due',
    });
  });

  it('ignores event types it has no mapping for', () => {
    expect(mapStripeEvent('charge.refunded', wrap({}))).toBeNull();
  });

  it('fails permanently when there is no email to match on', () => {
    expect(() => mapStripeEvent('customer.created', wrap({ id: 'cus_2' }))).toThrow(PermanentError);
  });
});
