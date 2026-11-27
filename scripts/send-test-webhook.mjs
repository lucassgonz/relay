// Sends a correctly signed Stripe "customer.created" event to a running relay.
// Usage: STRIPE_WEBHOOK_SECRET=whsec_change_me node scripts/send-test-webhook.mjs [url]
import { createHmac, randomUUID } from 'node:crypto';

const url = process.argv[2] ?? 'http://localhost:3000/webhooks/stripe';
const secret = process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_change_me';
const body = JSON.stringify({
  id: `evt_${randomUUID().slice(0, 8)}`,
  type: 'customer.created',
  data: { object: { id: 'cus_demo', email: 'demo@example.com', name: 'Demo Customer' } },
});
const t = Math.floor(Date.now() / 1000);
const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');

const res = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` },
  body,
});
console.log(res.status, await res.text());
