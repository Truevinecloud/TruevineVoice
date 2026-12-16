import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { MtnMomoClient, type MtnMomoCredentials } from './mtn-momo.client.js';

const CREDENTIALS: MtnMomoCredentials = {
  subscriptionKey: 'sub-key',
  apiUser: 'api-user',
  apiKey: 'api-key',
};

/**
 * Stub the global `fetch` for the duration of a test.
 *
 * Returns void: the stub is installed on the global and torn down in `afterEach`.
 * Tests that assert on the request URL/headers create their own `vi.fn()` so
 * they can inspect it directly instead of reading the helper's return value.
 */
function mockFetch(response: Response): void {
  const mock = vi.fn(() => Promise.resolve(response));
  vi.stubGlobal('fetch', mock);
}

describe('MtnMomoClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('obtains an access token from MTN OAuth2 endpoint', async () => {
    const response = new Response(
      JSON.stringify({ access_token: 'tok-123', token_type: 'Bearer', expires_in: 3600 }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
    const fetch = vi.fn(() => Promise.resolve(response));
    vi.stubGlobal('fetch', fetch);
    const client = new MtnMomoClient();
    const token = await client.getAccessToken(CREDENTIALS);
    expect(token.accessToken).toBe('tok-123');
    expect(fetch).toHaveBeenCalledWith(
      'https://sandbox.momodeveloper.mtn.com/collection/token/',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: expect.stringContaining('Basic '),
          'Ocp-Apim-Subscription-Key': 'sub-key',
        }),
      }),
    );
  });

  it('throws when token request fails', async () => {
    mockFetch(new Response('error', { status: 401, statusText: 'Unauthorized' }));
    const client = new MtnMomoClient();
    await expect(client.getAccessToken(CREDENTIALS)).rejects.toThrow(/token request failed/);
  });

  it('fails closed for the unverified production transport without making a request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const client = new MtnMomoClient();

    await expect(client.getAccessToken(CREDENTIALS, 'PRODUCTION')).rejects.toThrow(
      /production transport is not available/,
    );
    expect(fetch).not.toHaveBeenCalled();
    await expect(client.testConnection(CREDENTIALS, 'PRODUCTION')).resolves.toMatchObject({
      success: false,
    });
  });

  it('submits Request to Pay and returns reference ID', async () => {
    const response = new Response(null, { status: 202 });
    const fetch = vi.fn(() => Promise.resolve(response));
    vi.stubGlobal('fetch', fetch);
    const client = new MtnMomoClient();
    const result = await client.requestToPay(CREDENTIALS, 'access-token', {
      amount: '10000',
      currency: 'UGX',
      externalId: 'ext-1',
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      payer: { partyIdType: 'MSISDN', partyId: '256700000000' },
      payerMessage: 'Top-up',
      payeeNote: 'Wallet funding',
    });
    expect(result.status).toBe('PENDING');
    expect(result.referenceId).toBeDefined();
    expect(fetch).toHaveBeenCalledWith(
      'https://sandbox.momodeveloper.mtn.com/collection/v1_0/requesttopay',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
          'X-Reference-Id': result.referenceId,
          'X-Target-Environment': 'sandbox',
          'X-Callback-Url': 'https://voice.example.test/api/payments/mtn/callback',
          'Ocp-Apim-Subscription-Key': 'sub-key',
        }),
      }),
    );
  });

  it('throws when Request to Pay is not accepted', async () => {
    mockFetch(new Response('rejected', { status: 400, statusText: 'Bad Request' }));
    const client = new MtnMomoClient();
    await expect(
      client.requestToPay(CREDENTIALS, 'access-token', {
        amount: '10000',
        currency: 'UGX',
        externalId: 'ext-1',
        payer: { partyIdType: 'MSISDN', partyId: '256700000000' },
        payerMessage: 'Top-up',
        payeeNote: 'Wallet funding',
      }),
    ).rejects.toThrow(/Request to Pay failed/);
  });

  it('queries transaction status and returns authoritative result', async () => {
    const response = new Response(
      JSON.stringify({
        status: 'SUCCESSFUL',
        amount: '10000',
        currency: 'UGX',
        externalId: 'ext-1',
        payer: { partyIdType: 'MSISDN', partyId: '256700000000' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
    const fetch = vi.fn(() => Promise.resolve(response));
    vi.stubGlobal('fetch', fetch);
    const client = new MtnMomoClient();
    const status = await client.getTransactionStatus(CREDENTIALS, 'access-token', 'ref-123');
    expect(status.status).toBe('SUCCESSFUL');
    expect(status.amount).toBe('10000');
    expect(status.currency).toBe('UGX');
    expect(fetch).toHaveBeenCalledWith(
      'https://sandbox.momodeveloper.mtn.com/collection/v1_0/requesttopay/ref-123',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer access-token',
          'X-Target-Environment': 'sandbox',
        }),
      }),
    );
  });

  it('returns PENDING when MTN status is unrecognised', async () => {
    mockFetch(
      new Response(JSON.stringify({ status: 'UNKNOWN', amount: '10000', currency: 'UGX' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const client = new MtnMomoClient();
    const status = await client.getTransactionStatus(CREDENTIALS, 'access-token', 'ref-123');
    expect(status.status).toBe('PENDING');
  });
});
