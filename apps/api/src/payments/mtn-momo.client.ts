import { Injectable } from '@nestjs/common';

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

export interface MtnConnectionTestResult {
  readonly success: boolean;
  readonly message: string;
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
}
