# ADR 0030 — Voice credential rotation and re-encryption lifecycle

Status: Accepted for implementation

## Context

Platform Owners can save and verify Africa’s Talking credentials from Admin,
but a long-lived API key needs a reviewed replacement path, and a change to the
AES-256-GCM encryption key must not silently make stored ciphertext unreadable.
The Admin audit history also needs to answer “who changed this environment and
what happened?” without becoming a second copy of the secret.

The encryption primitives are already shared by `@truevine/telephony`; duplicating
cipher construction in the API or worker would risk divergent AAD and envelope
handling. Provider API keys must never be logged, returned in a response, or
placed in audit metadata.

## Decision

All credential encryption, decryption and decryptability checks use the shared
`@truevine/telephony` helpers and the `VOICE_CREDENTIAL_KEY` token. The API reads
`VOICE_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` through a separate explicit token with
`voiceKeyFromEnv`; a missing or malformed value fails closed with 503. Identical
current and previous keys are a 409 no-op because re-encryption would have no
effect.

`PUT /:environment/rotation` accepts exactly `{ apiKey: string }`, with 1–512
printable characters. It replaces only the selected environment’s ciphertext,
clears `checkedAt` and `checkResult`, sets `enabled = false`, increments the
optimistic version and audits `platform.voice_provider.credentials_rotated`.
The new key is never returned or logged.

`PUT /:environment/reencryption` accepts no secret in the body. It decrypts the
selected environment’s envelope with the previous key and environment AAD,
re-encrypts it with the current key, preserves all other stored fields including
the version, and audits `platform.voice_provider.credentials_reencrypted` with
only the first eight hex characters of the SHA-256 fingerprint of the current
key. It returns no plaintext path.

`GET /:environment/history` reads `identityAuditEvent` through Prisma with an
action prefix and environment JSON predicate. It returns only `occurredAt`,
`actorUserId`, `action`, `outcome` and an explicit metadata allowlist. Keys,
ciphertext, replacement API key values and raw provider payloads cannot be
returned even if a historical row contains them.

## Consequences

- Rotation is deliberately disruptive: verification and enablement must be
  repeated after a key change.
- Re-encryption is a migration action, not a credential change; a failed
  previous-key decryption leaves the stored record untouched.
- The audit trail is useful for governance without becoming a secret store.
- Live provider dispatch remains deferred; this ADR governs configuration state
  only.
