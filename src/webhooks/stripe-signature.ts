import { createHmac, timingSafeEqual } from 'node:crypto';

export class SignatureError extends Error {}

/**
 * Verifies a `Stripe-Signature` header (`t=<unix>,v1=<hex>[,v1=<hex>]`).
 *
 * - The HMAC is computed over the *raw* body bytes, never over re-serialised JSON,
 *   because key order and whitespace would change the digest.
 * - The timestamp check blocks replay of a captured request.
 * - timingSafeEqual avoids leaking how many leading bytes matched.
 */
export function verifyStripeSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  toleranceSeconds: number,
  now: () => number = () => Date.now(),
): void {
  if (!header) throw new SignatureError('missing signature header');

  const parts = header.split(',').map((p) => p.trim().split('=') as [string, string]);
  const timestamp = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(timestamp) || signatures.length === 0) {
    throw new SignatureError('malformed signature header');
  }

  const ageSeconds = Math.abs(now() / 1000 - timestamp);
  if (ageSeconds > toleranceSeconds) throw new SignatureError('timestamp outside tolerance');

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();

  const matches = signatures.some((sig) => {
    const given = Buffer.from(sig, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!matches) throw new SignatureError('signature mismatch');
}

/** Builds a valid header. Used by tests and by the local `scripts/send-test-webhook` helper. */
export function signStripePayload(rawBody: string, secret: string, timestamp: number): string {
  const sig = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `t=${timestamp},v1=${sig}`;
}
