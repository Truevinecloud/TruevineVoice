import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PaymentProviderEnvironment } from './payment-provider.contracts.js';

export interface MtnMomoCredentials {
  readonly subscriptionKey: string;
  readonly apiUser: string;
  readonly apiKey: string;
}

export interface MtnAccessToken {
  readonly accessToken: string;
  readonly tokenType: string;
  readonly expiresIn: number;
}

export interface MtnRequestToPayParams {
  readonly amount: string;
  readonly currency: string;
  readonly externalId: string;
  /** Persisted before the outbound call and reused on every retry. */
  readonly referenceId?: string;
  /** Registered application callback URL sent in MTN's X-Callback-Url header. */
  readonly callbackUrl?: string;
  readonly payer: { readonly partyIdType: string; readonly partyId: string };
  readonly payerMessage: string;
  readonly payeeNote: string;
}

export interface MtnRequestToPayResult {
  readonly referenceId: string;
  readonly status: 'PENDING' | 'SUCCESSFUL' | 'FAILED';
}

export interface MtnTransactionStatus {
  readonly amount: string;
  readonly currency: string;
  readonly externalId: string;
  readonly payer: { readonly partyIdType: string; readonly partyId: string };
  readonly status: 'PENDING' | 'SUCCESSFUL' | 'FAILED';
  readonly reason?: string;
}
export interface MtnConnectionTestResult {
  readonly message: string;
  readonly success: boolean;
  readonly accessTokenExpiresIn?: number;
}

export class MtnProviderUnavailableError extends Error {
  constructor(environment: PaymentProviderEnvironment) {
    super(`MTN ${environment.toLowerCase()} transport is not available.`);
    this.name = 'MtnProviderUnavailableError';
  }
}

/**
 * MTN Mobile Money Collections API client.
 *
 * Implements the OAuth2 token exchange flow:
 * POST /collection/token/ with Basic auth (apiUser:apiKey) and
 * Ocp-Apim-Subscription-Key header.
 *
 * The sandbox endpoint and X-Callback-Url request header are documented and
 * available to disposable tests.
 * The production Collection base/token contract is intentionally not guessed:
 * calls for that environment fail closed until the payment owner supplies and
 * reviews the endpoint.
 */
@Injectable()
export class MtnMomoClient {
  private static readonly SANDBOX_BASE_URL = 'https://sandbox.momodeveloper.mtn.com';
  private static readonly TOKEN_PATH = '/collection/token/';
  private static readonly REQUEST_TIMEOUT_MS = 10_000;

  supportsEnvironment(environment: PaymentProviderEnvironment): boolean {
    return environment === 'SANDBOX';
  }

  async getAccessToken(
    credentials: MtnMomoCredentials,
    environment: PaymentProviderEnvironment = 'SANDBOX',
  ): Promise<MtnAccessToken> {
    const baseUrl = this.baseUrl(environment);
    const url = `${baseUrl}${MtnMomoClient.TOKEN_PATH}`;
    const basicAuth = Buffer.from(
      `${credentials.apiUser}:${credentials.apiKey}`,
    ).toString('base64');

    const response = await this.fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': credentials.subscriptionKey,
        Authorization: `Basic ${basicAuth}`,
      },
    });

    if (!response.ok) {
      throw new Error(`MTN MoMo token request failed: ${response.status}`);
    }

    const data = (await response.json()) as {
      access_token?: string;
      token_type?: string;
      expires_in?: number;
    };

    if (!data.access_token) {
      throw new Error('MTN MoMo token response missing access_token');
    }

    return {
      accessToken: data.access_token,
      tokenType: data.token_type ?? 'Bearer',
      expiresIn: data.expires_in ?? 3600,
    };
  }

  async testConnection(
    credentials: MtnMomoCredentials,
    environment: PaymentProviderEnvironment = 'SANDBOX',
  ): Promise<MtnConnectionTestResult> {
    if (!this.supportsEnvironment(environment)) {
      return {
        success: false,
        message: 'MTN production transport is unavailable until its verified API contract is configured.',
      };
    }
    try {
      const token = await this.getAccessToken(credentials, environment);
      return {
        success: true,
        message: `MTN MoMo ${environment.toLowerCase()} connection verified successfully.`,
        accessTokenExpiresIn: token.expiresIn,
      };
    } catch (error) {
      return {
        success: false,
        message: `MTN MoMo connection failed: ${error instanceof Error ? error.message : 'transport unavailable'}`,
      };
    }
  }
  private static readonly REQUEST_TO_PAY_PATH = '/collection/v1_0/requesttopay';
  private static readonly TRANSACTION_STATUS_PATH = '/collection/v1_0/requesttopay/';

  async requestToPay(
    credentials: MtnMomoCredentials,
    accessToken: string,
    params: MtnRequestToPayParams,
    environment: PaymentProviderEnvironment = 'SANDBOX',
  ): Promise<MtnRequestToPayResult> {
    const referenceId = params.referenceId ?? randomUUID();
    const url = `${this.baseUrl(environment)}${MtnMomoClient.REQUEST_TO_PAY_PATH}`;

    const response = await this.fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': credentials.subscriptionKey,
        Authorization: `Bearer ${accessToken}`,
        'X-Reference-Id': referenceId,
        'X-Target-Environment': this.targetEnvironment(environment),
        ...(params.callbackUrl ? { 'X-Callback-Url': params.callbackUrl } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: params.amount,
        currency: params.currency,
        externalId: params.externalId,
        payer: params.payer,
        payerMessage: params.payerMessage,
        payeeNote: params.payeeNote,
      }),
    });

    if (response.status !== 202) {
      throw new Error(`MTN MoMo Request to Pay failed: ${response.status}`);
    }

    return { referenceId, status: 'PENDING' };
  }

  async getTransactionStatus(
    credentials: MtnMomoCredentials,
    accessToken: string,
    referenceId: string,
    environment: PaymentProviderEnvironment = 'SANDBOX',
  ): Promise<MtnTransactionStatus> {
    const url = `${this.baseUrl(environment)}${MtnMomoClient.TRANSACTION_STATUS_PATH}${encodeURIComponent(referenceId)}`;

    const response = await this.fetchWithTimeout(url, {
      method: 'GET',
      headers: {
        'Ocp-Apim-Subscription-Key': credentials.subscriptionKey,
        Authorization: `Bearer ${accessToken}`,
        'X-Target-Environment': this.targetEnvironment(environment),
      },
    });

    if (!response.ok) {
      throw new Error(`MTN MoMo transaction status lookup failed: ${response.status}`);
    }

    const data = (await response.json()) as {
      amount?: string;
      currency?: string;
      externalId?: string;
      payer?: { partyIdType?: string; partyId?: string };
      status?: string;
      reason?: string;
    };

    return {
      amount: data.amount ?? '0',
      currency: data.currency ?? '',
      externalId: data.externalId ?? '',
      payer: {
        partyIdType: data.payer?.partyIdType ?? 'MSISDN',
        partyId: data.payer?.partyId ?? '',
      },
      status: data.status === 'SUCCESSFUL' ? 'SUCCESSFUL' : data.status === 'FAILED' ? 'FAILED' : 'PENDING',
      reason: data.reason,
    };
  }

  private baseUrl(environment: PaymentProviderEnvironment): string {
    if (environment !== 'SANDBOX') throw new MtnProviderUnavailableError(environment);
    return MtnMomoClient.SANDBOX_BASE_URL;
  }

  private targetEnvironment(environment: PaymentProviderEnvironment): string {
    if (environment === 'SANDBOX') return 'sandbox';
    // This branch is intentionally unreachable while the production contract
    // is unverified. Keep the value explicit so it cannot silently fall back
    // to the sandbox target if production support is later enabled.
    throw new MtnProviderUnavailableError(environment);
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MtnMomoClient.REQUEST_TIMEOUT_MS);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
      throw new Error(
        error instanceof Error && error.name === 'AbortError'
          ? 'MTN MoMo request timed out.'
          : 'MTN MoMo request failed.',
        { cause: error },
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}


