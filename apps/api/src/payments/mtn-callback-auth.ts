import { Inject, Injectable, Optional } from '@nestjs/common';

import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import { PAYMENT_INTENT_STORE } from './payment-intents.tokens.js';
import { isMtnSandboxOrganizationAllowed } from './mtn-sandbox-policy.js';

/**
 * Callback authentication is deliberately a port, not an invented MTN
 * signature implementation. The reviewed MTN material does not establish a
 * signature header, shared secret, or approved source-IP list for this
 * deployment.
 */
export const MTN_CALLBACK_AUTHENTICATOR = Symbol('MTN_CALLBACK_AUTHENTICATOR');

type MtnCallbackHeaders = Readonly<Record<string, string | string[] | undefined>>;

export interface MtnCallbackAuthenticator {
  authenticate(
    headers: MtnCallbackHeaders,
    payload: unknown,
  ): Promise<string | null> | string | null;
}

/** Safe default: public callback ingress remains disabled until the contract is supplied. */
export class DisabledMtnCallbackAuthenticator implements MtnCallbackAuthenticator {
  authenticate(_headers: MtnCallbackHeaders, _payload: unknown): null {
    return null;
  }
}

/**
 * Sandbox callback gate.
 *
 * MTN's sandbox callback is an unauthenticated notification in the reviewed
 * contract, so this class does not treat the body as proof or claim to verify
 * a provider signature. It authenticates the only routing fact available
 * before provider verification: the callback must name a durable MTN sandbox
 * intent in the explicitly designated test organization. The processor then
 * performs the independent MTN status lookup and the atomic settlement.
 *
 * Production intents can never pass this gate. If a production deployment has
 * no sandbox organization binding, public callback ingress remains disabled.
 */
@Injectable()
export class SandboxMtnCallbackAuthenticator implements MtnCallbackAuthenticator {
  constructor(
    @Inject(PAYMENT_INTENT_STORE) private readonly paymentIntents: PaymentIntentStore,
    @Optional() @Inject(APP_CONFIG) private readonly config?: ApiConfig,
  ) {}

  async authenticate(_headers: MtnCallbackHeaders, payload: unknown): Promise<string | null> {
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }
    const externalId = (payload as Record<string, unknown>)['externalId'];
    if (typeof externalId !== 'string' || !UUID.test(externalId)) {
      return null;
    }

    const organizationId = this.config?.mtnSandboxOrganizationId;
    if (
      organizationId === null ||
      organizationId === undefined ||
      !isMtnSandboxOrganizationAllowed(this.config, organizationId)
    ) {
      return null;
    }

    const intent = await this.paymentIntents.findByIdempotencyKey(organizationId, externalId);
    if (!intent || intent.provider !== 'MTN_MOMO' || intent.environment !== 'SANDBOX') {
      return null;
    }
    return intent.organizationId;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
