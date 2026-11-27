import { SignatureError, signStripePayload, verifyStripeSignature } from './stripe-signature';

const secret = 'whsec_test_secret';
const body = '{"id":"evt_1","type":"customer.created"}';
const now = 1_800_000_000;
const clock = () => now * 1000;

describe('verifyStripeSignature', () => {
  it('accepts a valid signature', () => {
    const header = signStripePayload(body, secret, now);
    expect(() => verifyStripeSignature(Buffer.from(body), header, secret, 300, clock)).not.toThrow();
  });

  it('accepts when any of several v1 signatures matches (secret rotation)', () => {
    const good = signStripePayload(body, secret, now).split(',')[1];
    const header = `t=${now},v1=${'0'.repeat(64)},${good}`;
    expect(() => verifyStripeSignature(Buffer.from(body), header, secret, 300, clock)).not.toThrow();
  });

  it('rejects a tampered body', () => {
    const header = signStripePayload(body, secret, now);
    const tampered = Buffer.from(body.replace('evt_1', 'evt_2'));
    expect(() => verifyStripeSignature(tampered, header, secret, 300, clock)).toThrow('signature mismatch');
  });

  it('rejects the wrong secret', () => {
    const header = signStripePayload(body, 'another_secret', now);
    expect(() => verifyStripeSignature(Buffer.from(body), header, secret, 300, clock)).toThrow(SignatureError);
  });

  it('rejects a replayed request outside the tolerance window', () => {
    const header = signStripePayload(body, secret, now - 301);
    expect(() => verifyStripeSignature(Buffer.from(body), header, secret, 300, clock)).toThrow('tolerance');
  });

  it.each([undefined, '', 'garbage', `t=${now}`, 'v1=abc'])('rejects malformed header %p', (header) => {
    expect(() => verifyStripeSignature(Buffer.from(body), header, secret, 300, clock)).toThrow(SignatureError);
  });
});
