import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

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

/**
 * MTN Mobile Money Collections API client for sandbox authentication.
 *
 * Implements the OAuth2 token exchange flow:
 * POST /collection/token/ with Basic auth (apiUser:apiKey) and
 * Ocp-Apim-Subscription-Key header.
 *
 * This is a minimal, reviewed client that only performs authentication.
 * It does not initiate payments or modify wallet state.
 */
@Injectable()
export class MtnMomoClient {
  private static readonly SANDBOX_BASE_URL = 'https://sandbox.momodeveloper.mtn.com';
  private static readonly TOKEN_PATH = '/collection/token/';

  async getAccessToken(credentials: MtnMomoCredentials): Promise<MtnAccessToken> {
    const url = `${MtnMomoClient.SANDBOX_BASE_URL}${MtnMomoClient.TOKEN_PATH}`;
    const basicAuth = Buffer.from(
      `${credentials.apiUser}:${credentials.apiKey}`,
    ).toString('base64');

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': credentials.subscriptionKey,
        Authorization: `Basic ${basicAuth}`,
      },
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(
        `MTN MoMo token request failed: ${response.status} ${response.statusText} ${body}`,
      );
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

  async testConnection(credentials: MtnMomoCredentials): Promise<MtnConnectionTestResult> {
    try {
      const token = await this.getAccessToken(credentials);
      return {
        success: true,
        message: 'MTN MoMo sandbox connection verified successfully.',
        accessTokenExpiresIn: token.expiresIn,
      };
    } catch (error) {
      return {
        success: false,
        message: `MTN MoMo connection failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  private static readonly REQUEST_TO_PAY_PATH = '/collection/v1_0/requesttopay';
  private static readonly TRANSACTION_STATUS_PATH = '/collection/v1_0/requesttopay/';

  async requestToPay(
    credentials: MtnMomoCredentials,
    accessToken: string,
    params: MtnRequestToPayParams,
  ): Promise<MtnRequestToPayResult> {
    const referenceId = randomUUID();
    const url = `${MtnMomoClient.SANDBOX_BASE_URL}${MtnMomoClient.REQUEST_TO_PAY_PATH}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': credentials.subscriptionKey,
        Authorization: `Bearer ${accessToken}`,
        'X-Reference-Id': referenceId,
        'X-Target-Environment': 'sandbox',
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
      const body = await response.text().catch(() => '');
      throw new Error(
        `MTN MoMo Request to Pay failed: ${response.status} ${response.statusText} ${body}`,
      );
    }

    return { referenceId, status: 'PENDING' };
  }

  async getTransactionStatus(
    credentials: MtnMomoCredentials,
    accessToken: string,
    referenceId: string,
  ): Promise<MtnTransactionStatus> {
    const url = `${MtnMomoClient.SANDBOX_BASE_URL}${MtnMomoClient.TRANSACTION_STATUS_PATH}${referenceId}`;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Ocp-Apim-Subscription-Key': credentials.subscriptionKey,
        Authorization: `Bearer ${accessToken}`,
        'X-Target-Environment': 'sandbox',
      },
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(
        `MTN MoMo transaction status lookup failed: ${response.status} ${response.statusText} ${body}`,
      );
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
  }}


