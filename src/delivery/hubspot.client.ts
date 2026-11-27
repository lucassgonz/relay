import { errorForStatus, RetryableError } from './errors';

export type FetchFn = typeof fetch;
export const FETCH = Symbol('FETCH');

export interface ContactUpsert {
  email: string;
  properties: Record<string, string>;
}

/** Thin HubSpot CRM client: only the one endpoint this service needs. */
export class HubSpotClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchFn: FetchFn,
    private readonly timeoutMs = 10_000,
  ) {}

  /** Upserts by email, so re-delivering the same event cannot create a duplicate contact. */
  async upsertContact({ email, properties }: ContactUpsert): Promise<void> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/crm/v3/objects/contacts/batch/upsert`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          inputs: [{ idProperty: 'email', id: email, properties: { email, ...properties } }],
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new RetryableError(`network error: ${(err as Error).message}`);
    }
    if (!res.ok) throw errorForStatus(res.status, await res.text());
  }
}
