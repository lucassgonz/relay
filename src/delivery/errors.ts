/** A failure worth retrying: rate limits, 5xx, timeouts, network errors. */
export class RetryableError extends Error {}

/** A failure retrying cannot fix: bad payload, 4xx validation errors, missing data. */
export class PermanentError extends Error {}

/** Classifies an HTTP response from a destination API. */
export function errorForStatus(status: number, body: string): Error {
  const msg = `HTTP ${status}: ${body.slice(0, 300)}`;
  if (status === 429 || status >= 500) return new RetryableError(msg);
  return new PermanentError(msg);
}
