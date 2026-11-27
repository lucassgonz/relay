import { PermanentError } from './errors';
import { ContactUpsert } from './hubspot.client';

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined);

function splitName(name: string | undefined): Record<string, string> {
  if (!name) return {};
  const [first, ...rest] = name.trim().split(/\s+/);
  return { firstname: first ?? '', lastname: rest.join(' ') };
}

/**
 * Pure mapping from a Stripe event to the CRM change it implies. Returns null for
 * event types we deliberately ignore. Keeping this free of I/O makes it trivial to test.
 */
export function mapStripeEvent(type: string, payload: Obj): ContactUpsert | null {
  const object = ((payload.data as Obj | undefined)?.object ?? {}) as Obj;

  switch (type) {
    case 'customer.created':
    case 'customer.updated': {
      const email = str(object.email);
      if (!email) throw new PermanentError('customer has no email');
      const props: Record<string, string> = { ...splitName(str(object.name)) };
      const phone = str(object.phone);
      if (phone) props.phone = phone;
      props.stripe_customer_id = String(object.id ?? '');
      return { email, properties: props };
    }

    case 'invoice.paid': {
      const email = str(object.customer_email);
      if (!email) throw new PermanentError('invoice has no customer_email');
      const cents = Number(object.amount_paid ?? 0);
      const paidAt = Number((object.status_transitions as Obj | undefined)?.paid_at ?? 0);
      return {
        email,
        properties: {
          lifecyclestage: 'customer',
          last_payment_amount: (cents / 100).toFixed(2),
          last_payment_currency: String(object.currency ?? '').toUpperCase(),
          ...(paidAt ? { last_payment_date: new Date(paidAt * 1000).toISOString().slice(0, 10) } : {}),
        },
      };
    }

    case 'invoice.payment_failed': {
      const email = str(object.customer_email);
      if (!email) throw new PermanentError('invoice has no customer_email');
      return { email, properties: { payment_status: 'past_due' } };
    }

    default:
      return null;
  }
}
