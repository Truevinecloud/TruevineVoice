# Runbook — first controlled Africa's Talking outbound call (W4-01)

Status: **prepared, NOT executed**. This runbook is owner instructions only. It
does not authorize a call, activate a real provider, change billing state, send
SMS, release queued campaigns or perform a financial transaction. No step below
may be executed without the Platform Owner's separate written authorization.

The call remains the unmet W4-01 acceptance criterion, **"Controlled real call
initiated"**. W4-01 stays `In Progress` until the call is actually placed and
evidence is recorded.

## Scope and safety boundary

- Admin UI: `https://admin.voice.truevinecloud.online/admin` → **Settings →
  Voice Providers**. The customer host deliberately has no `/admin` route.
- Admin access is restricted by source IP and an authenticated Platform Owner
  session; client-supplied forwarding headers are rejected.
- Provider activation is an explicit Platform Owner action. It never places a
  call, releases a campaign or enables billing by itself.
- Production is disabled by default at three independent gates: deployment
  secrets (`VOICE_PRODUCTION_ACTIVATION_AUTHORIZED`,
  `VOICE_RUNTIME_CONFIG_ENABLED`), stored provider `enabled` state, and worker
  `CAMPAIGN_EXECUTION_MODE` (hard-disabled in production).
- This runbook assumes the release containing the activation, rotation,
  re-encryption, history and readiness controls has been merged and deployed.
  Verify the deployed SHA in `/health` before starting.

## Owner procedure

### 1. Obtain Africa's Talking credentials

1. Sign in at `https://account.africastalking.com` with the owner account.
2. Create or select a **live application** for Uganda; confirm Voice is enabled
   for that application. Sandbox credentials cannot place a real call, and the
   sandbox has no usable voice number.
3. Record the **application username** shown in the dashboard (not the API key).
4. Generate an **API key** for that application. Copy it directly into the
   secure Admin form in step 3; never paste it into chat, tickets, logs, email
   or a committed file. If a key has ever been shared, rotate it before use.
5. Request a provider-issued **Test Number** through
   `Voice → Phone Numbers → request form → Category: Test Number`, and record
   the allocated E.164 number (for example `+2567XXXXXXXX`). A normal number
   requires a contract, invoice and payment; a Test Number is the intended path
   for this single controlled call, but its cost must be confirmed in writing.

### 2. Review applicable charges before any configuration

Email `voice@africastalking.com` and obtain written answers on: (a) whether the
Test Number is free, (b) whether the first short call is free, (c) whether
billing is per second or per minute, (d) VAT/minimum charges, (e) whether the
approved recipient is permitted for this application and number. Published
Uganda rates at the time of writing were UGX 290/minute outgoing; the approved
maximum for the prepared call is **UGX 290** unless the provider confirms
otherwise. Treat the sandbox balance as simulator credit, not live money.

### 3. Configure the application in the Admin UI

1. Open `https://admin.voice.truevinecloud.online/admin/settings/voice-providers`
   from an approved operator address.
2. Select environment **PRODUCTION**. Confirm the page shows the correct
   provider overview and that the API-key field is empty and write-only (saved
   keys are never displayed).
3. Enter the application username and the provider-issued E.164 voice number.
4. Enter the API key into the write-only field and **Save**. Saving clears any
   previous connection verification and disables the stored configuration until
   it is re-verified — this is intentional fail-closed behavior.
5. Use **Rotate API key** if a credential must be replaced. Rotation also
   clears verification, disables configuration and increments the version.
6. Use **Re-encrypt stored credential** only when the platform encryption key
   has been rotated by the operator. It requires the previous key to be
   configured as a deployment secret and never returns plaintext.
7. Review **Configuration history** to confirm the actor, action and timestamp
   of each sanitized change. History contains no credential material.

### 4. Test the connection

1. Click **Test Connection** on the PRODUCTION row.
2. This calls only the read-only Africa's Talking application-data endpoint;
   it places **no call** and does not change a wallet.
3. Proceed only if the status becomes **Successfully verified**. `Failed
   connection` or `Verification unavailable` means stop and investigate; do not
   activate on an unverified configuration.

### 5. Review readiness

1. Confirm the readiness panel for PRODUCTION reports `ready` and shows no
   blocking reasons. Readiness checks stored facts only: an encrypted,
   decryptable credential, a verified connection, a valid E.164 voice number,
   `enabled`, the production deployment gate and emergency-stop state. It makes
   no outbound provider call.
2. If readiness is `not-ready`, resolve the listed reason before continuing.
   Typical reasons: credential missing/undecryptable, connection not verified,
   invalid voice number, configuration disabled, production gate off, or
   emergency stop active.

### 6. Prepare and authorize the single recipient

1. The only approved destination for the first call is `+256766207549` (E.164,
   Uganda). Any other number requires new written approval.
2. Host one short prerecorded audio file at an HTTPS URL and record it. The
   adapter plays it via the documented `callActions` `Play` action, so no public
   callback/VoiceXML endpoint is needed for the greeting.
3. Confirm dispatch is disabled: no campaign may be scheduled or released for
   this test. The one-off call must use a single idempotency key and there must
   be no automatic retry on an ambiguous provider response.
4. Confirm callback/execution readiness: public callback ingress remains off
   until the callback security contract is separately approved; the final call
   state must be read from the provider dashboard. Do not invent a provider
   signature scheme or bypass the unresolved callback security decision.

### 7. Activate the provider (explicit, auditable)

1. In the PRODUCTION row, use **Activate**. The UI requires typing the exact
   confirmation word `ACTIVATE` before it will submit.
2. The API accepts activation only with the explicit authorization token
   `PLATFORM_OWNER_ACTIVATION` and requires Platform Owner permission, valid
   encrypted credentials, a verified connection, a valid E.164 voice number,
   the production deployment gate and no emergency stop.
3. Confirm the activation appears in **Configuration history** with the acting
   user and timestamp. Activation alone does not place a call or enable billing.
4. To reverse this safely, use **Deactivate** with confirmation word
   `DEACTIVATE`. Deactivation is also audited and takes effect immediately.

### 8. Authorize and place exactly one call

1. Obtain explicit written authorization naming: environment PRODUCTION, one
   call, destination `+256766207549`, the prerecorded audio URL, no retries, and
   the maximum charge (UGX 290 unless provider-confirmed otherwise).
2. Confirm the deployment secrets required for runtime dispatch are set by the
   operator (`VOICE_RUNTIME_CONFIG_ENABLED=true` and
   `VOICE_PRODUCTION_ACTIVATION_AUTHORIZED=true`) and that emergency stop is off.
   If the runtime gate is off, dispatch fails closed and no call can be placed.
3. Execute the single call once through the authorized one-off path with a
   fresh idempotency key. Capture the returned `sessionId`.
4. Read the final outcome and cost from the Africa's Talking dashboard. **Do
   not retry**, even on an ambiguous response; use the durable reconciliation
   path instead. No campaign is executed.
5. Record the evidence: timestamp, `sessionId`, observed state, actual charge,
   and the deployed production SHA from `/health`. Only then may W4-01 be
   marked Done.

## Stop conditions

Stop immediately and do not proceed if: the deployed SHA does not match the
reviewed release; the connection is not verified; readiness reports any reason;
the voice number is not provider-issued and E.164; the recipient or charge is not
explicitly approved; emergency stop is active; callback security is claimed to
be solved without an approved contract; or any credential appears in chat, logs
or source control.

## Related documents

- `docs/w4-01-africas-talking-contract.md` — verified provider REST contract.
- `docs/adr/0028-admin-voice-provider-configuration.md` — Admin configuration boundary.
- `docs/runbooks/production-deployment.md` — deployment and approval gates.
- `F:\TruevineVoice\docs\w4-04-first-live-call-readiness.md` — pre-existing
  prepared-call evidence and provider pricing sources.
