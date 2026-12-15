/**
 * Callback authentication is deliberately a port, not an invented MTN
 * signature implementation. The reviewed MTN material does not establish a
 * signature header, shared secret, or approved source-IP list for this
 * deployment.
 */
export const MTN_CALLBACK_AUTHENTICATOR = Symbol('MTN_CALLBACK_AUTHENTICATOR');

export interface MtnCallbackAuthenticator {
  authenticate(
    headers: Readonly<Record<string, string | string[] | undefined>>,
    payload: unknown,
  ): Promise<string | null> | string | null;
}

/** Safe default: public callback ingress remains disabled until the contract is supplied. */
export class DisabledMtnCallbackAuthenticator implements MtnCallbackAuthenticator {
  authenticate(): null {
    return null;
  }
}
