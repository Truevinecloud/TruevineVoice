# ADR 0029 — Platform Owner voice-provider activation governance

Status: Accepted for implementation; production activation remains opt-in

## Context

ADR 0028 opened the Admin configuration screen for Africa’s Talking credentials
but left activation disabled. The API already stored separate Sandbox and
Production configurations and could verify application credentials, but an
implicit `{ enabled: true }` flag would let any caller holding the technical
write permission enable an environment without recording why, without checking
the stored facts needed to place calls, and without a deployment-level kill
switch.

Activation is a governance decision, not a provider call. It must not place a
call, release queued campaign work, change billing, or make the system depend on
a live provider being reachable. Technical diagnostics must also stop describing
the provider as “not integrated” when configuration and stored readiness facts
are in fact available.

## Decision

Activation and deactivation use `PUT
/platform/voice-providers/:environment/activation` with a strict body of exactly
`{ enabled: boolean, authorization: 'PLATFORM_OWNER_ACTIVATION' }`. Any missing,
extra or differently named field is a 400. The route keeps `SessionGuard`,
`PlatformGuard`, `platform:technical:write` and `CsrfGuard`.

Enabling requires all of the following stored facts and injected gates:

- a saved configuration for the selected `SANDBOX` or `PRODUCTION` environment;
- a current encryption key that can decrypt that environment’s ciphertext under
  its environment-specific AAD;
- `checkResult === 'verified'` with a recorded `checkedAt`;
- a non-empty E.164 provider-issued `voiceNumber`;
- for Production only, `VOICE_PRODUCTION_ACTIVATION_AUTHORIZED === 'true'`;
- no global `VOICE_EMERGENCY_STOP === 'true'`.

The two gates are injected through explicit tokens and default to false when
absent or malformed. The emergency stop blocks enablement and readiness, but an
explicit deactivation remains available so an operator can always disable a
provider. Deactivation and enablement are audited as
`platform.voice_provider.activated` / `.deactivated` without secret material.
Activation uses no outbound fetch.

`GET /:environment/readiness` and the configuration list expose the same
stored-fact readiness calculation, with stable reason codes and messages.
`TechnicalModule` imports `VoiceProvidersModule`, and `TechnicalService` reports
configured/enabled/ready or not-ready states with those reasons. Technical
diagnostics explicitly state that no live provider call was made.

## Consequences

- A verified credential alone cannot enable an environment; readiness is an
  explicit, inspectable state.
- Provider outages do not change readiness or block deactivation, because no
  live availability claim is part of this decision.
- Production requires a deliberate deployment secret in addition to Platform
  Owner authorization. That secret does not itself enable calls; it only removes
  one governance gate.
- Live voice dispatch, call billing and campaign release remain deferred and
  separately authorized.
