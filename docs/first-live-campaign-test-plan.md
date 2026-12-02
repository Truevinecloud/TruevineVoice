# First Controlled Live Campaign Test Plan

This plan prepares the first controlled live campaign test for explicit Project Owner
approval. No real call is initiated until every readiness gate is satisfied and the
owner separately authorizes the exact test parameters.

## 1. Test parameters (proposed, requires owner approval)

| Parameter | Proposed value | Owner decision |
|-----------|---------------|----------------|
| Organization | One authorized organization | Approve |
| Recipient | One consenting recipient | Approve |
| Telephone number | One explicitly approved E.164 number | Approve |
| Recording | One existing approved recording | Approve |
| Campaign count | One campaign | Approve |
| Call attempts | One call attempt | Approve |
| Retries | No automatic retry | Approve |
| SMS fallback | None | Approve |
| Tariff | One approved production tariff | Approve |
| Currency | UGX (or owner-approved currency) | Approve |
| Spending cap | Explicitly approved maximum cost in minor units | Approve |
| Idempotency key | Single durable key reused on any retry | Approve |

## 2. Readiness gates (all must be satisfied before any call)

| Gate | Requirement | Status |
|------|-------------|--------|
| W7-03 security | Release-blocking security checks passed | Pending |
| Live security acceptance | Required live security acceptance completed | Pending |
| Provider configuration | Africa's Talking Production configuration verified in Admin | Pending |
| Callback readiness | Callback endpoint verified and ready to receive provider events | Pending |
| Approved pricing | Production tariff with currency, effective dates, charging increments available | Pending |
| Wallet controls | Wallet reservation and settlement operational | Pending |
| Activation endpoint | Campaign activate/schedule routes implemented and deployed | Pending |
| Emergency stop | Emergency-stop controls operational and tested | Pending |
| Recipient consent | Consent confirmed for the exact recipient number | Pending |
| Test number | Exact E.164 telephone number confirmed by owner | Pending |
| Spending cap | Maximum financial exposure confirmed and documented | Pending |
| Stop conditions | Stop conditions and cleanup plan documented | Pending |
| Owner authorization | Project Owner separately authorizes the exact test | Pending |

## 3. Procedure (after owner approval)

### 3.1 Pre-call verification

1. Confirm Africa's Talking Production provider is configured, verified, and enabled in the Admin voice-providers page.
2. Confirm readiness shows no blocking reasons (not `DISABLED`, `NOT_VERIFIED`, `PRODUCTION_GATE_DISABLED`, `EMERGENCY_STOP`).
3. Confirm the approved tariff is loaded and pricing preflight returns `estimated` (not `unavailable`).
4. Confirm the organization wallet has sufficient balance to cover the spending cap.
5. Confirm the campaign draft exists with the approved recording, recipient group, and schedule.
6. Confirm recipient consent is recorded and not suppressed.

### 3.2 Campaign activation

1. The authorized organization member opens the campaign draft in the customer portal.
2. Runs preflight — confirms `valid: true`, `eligibleContactCount >= 1`, `pricing.status: 'estimated'`.
3. Submits activation with an `Idempotency-Key` header (durable, single-use key).
4. Confirms the response returns the execution ID and accepted revision.
5. Confirms preflight on retry with the same key returns the stored result (no second execution).

### 3.3 Call execution

1. The worker picks up the execution job from the BullMQ queue.
2. The worker checks emergency stop, dispatch epoch, and schedule gating before dispatch.
3. A single call attempt is placed to the approved recipient number using the approved recording.
4. No automatic retry occurs on failure.
5. No SMS fallback is triggered.
6. The Africa's Talking callback is received, normalized, and recorded against the session ID.
7. Call state transitions are persisted (DIALING → RINGING → ANSWERED/NO_ANSWER/FAILED/BUSY/COMPLETED).

### 3.4 Settlement

1. Wallet reservation is applied per the approved tariff (integer minor units, UGX).
2. On call completion, the reservation is settled or released per the call outcome.
3. A compensating ledger entry is made for any correction (no entry is ever edited or deleted).
4. The spending cap is never exceeded.

### 3.5 Post-call verification

1. Campaign status report shows the execution with the correct call outcome.
2. Wallet transactions show the settlement ledger entry.
3. Audit trail records the activation, call, and settlement events.
4. Emergency stop remains available and operational.
5. No foreign data or cross-organization leakage is observed.

## 4. Stop conditions

Execution stops immediately if any of the following occur:

- Emergency stop is activated for the campaign or organization.
- The spending cap would be exceeded.
- The recipient revokes consent before the call.
- The Africa's Talking provider returns an authentication or credit failure.
- Any callback validation fails (signature, shape, duplicate).
- The Project Owner issues a stop instruction.

## 5. Cleanup plan

After the test:

1. The campaign is left in its terminal state (COMPLETED or FAILED) — not deleted.
2. The wallet ledger entry is retained as an immutable audit record.
3. The recipient snapshot is retained for the campaign execution.
4. The idempotency key is retained (never reused for a different operation).
5. No production data is edited or deleted directly — corrections go through compensating ledger entries only.

## 6. Owner authorization required

The Project Owner must separately authorize, in writing:

1. The exact recipient telephone number.
2. The exact recording to be used.
3. The approved tariff and spending cap (maximum cost in minor units).
4. The exact date/time window for the test.
5. The stop conditions and cleanup plan above.

**No call is initiated until the owner provides separate written authorization for each item above.**
