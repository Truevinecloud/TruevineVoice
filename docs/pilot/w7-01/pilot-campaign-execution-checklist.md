# W7-01 Pilot Campaign Execution Checklist

## Purpose

Mandatory preflight and post-campaign verification checklist for controlled real campaigns during pilot period. **This checklist fails closed** — any unverified mandatory requirement blocks campaign execution.

---

## Pre-Campaign Mandatory Verification

### Section 1: Organization & Authorization

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| 1.1 | Pilot organization approved and active | Check `Organization.suspendedAt IS NULL` in Pilot Acceptance Register | ☐ | |
| 1.2 | Campaign operator authorized (CAMPAIGN_MANAGER or ADMIN) | Verify membership role via `/me` or admin console | ☐ | |
| 1.3 | Campaign use case approved for this pilot org | Cross-reference with Pilot Acceptance Register approved use cases | ☐ | |
| 1.4 | Platform Owner explicit execution authorization | Written approval (email/record) for this specific campaign | ☐ | |

### Section 2: Recipient Consent & Suppression

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| 2.1 | All target contacts have `voiceConsentAt` not null | Campaign preflight `eligibleContactCount` > 0 | ☐ | |
| 2.2 | Consent purpose matches campaign purpose | Compare `voiceConsentPurpose` with campaign use case | ☐ | |
| 2.3 | No target contacts suppressed (`suppressedAt IS NULL`) | Preflight excludes suppressed; verify count | ☐ | |
| 2.4 | Contact group(s) selected match approved audience | Verify `audienceGroupIds` against approved groups | ☐ | |
| 2.5 | Recipient count within approved limit | Preflight `eligibleContactCount` ≤ approved max | ☐ | |
| 2.6 | Opt-out process tested and functional | Verify DTMF/SMS/email opt-out paths documented | ☐ | |

### Section 3: Audio Content

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| 3.1 | Audio asset exists and accessible | `AudioAsset` record exists, `storageKey` valid | ☐ | |
| 3.2 | Audio content approved for this campaign | Content review sign-off (script matches recording/TTS) | ☐ | |
| 3.3 | Audio format/duration compliant | WAV/MP3, ≤ 10 MB, duration reasonable for use case | ☐ | |
| 3.4 | Audio asset linked to campaign | `Campaign.audioAssetId` set to approved asset | ☐ | |

### Section 4: Production Provider Readiness

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| 4.1 | Africa's Talking production credentials configured | `VoiceProviderConfiguration` record exists, `enabled=true`, `environment=PRODUCTION` | ☐ | |
| 4.2 | Provider health status healthy | `ProviderMonitor.healthStatus = 'healthy'` (or sandbox equivalent) | ☐ | |
| 4.3 | Callback endpoint configured and reachable | `VoiceProviderConfiguration.callbackUrl` set, HTTPS, verified | ☐ | |
| 4.4 | Callback signature verification functional | Test callback processed successfully | ☐ | |
| 4.5 | Voice number (caller ID) configured | `VoiceProviderConfiguration.voiceNumber` set, E.164 | ☐ | |

### Section 5: Tariffs & Wallet

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| 5.1 | Approved tariff for destination country | `@truevine/pricing` rate exists for Uganda (+256) | ☐ | |
| 5.2 | Campaign preflight pricing returned | Preflight `pricing` object populated with rates | ☐ | |
| 5.3 | Estimated campaign cost calculated | `eligibleContactCount * ratePerSecond * avgDuration` ≤ wallet balance | ☐ | |
| 5.4 | Wallet balance sufficient | `SUM(WalletEntry.amountMinor) ≥ estimatedCostMinor + buffer` | ☐ | |
| 5.5 | Buffer for retries included | Estimated cost includes `retryMaxAttempts` | ☐ | |
| 5.6 | No pending top-up requests blocking | `TopUpRequest` status not blocking wallet | ☐ | |

### Section 6: Campaign Configuration Limits

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| 6.1 | Recipient count ≤ approved max | `eligibleContactCount` ≤ org/pilot limit | ☐ | |
| 6.2 | Concurrency ≤ approved max | Campaign config + platform limits checked | ☐ | |
| 6.3 | Retry attempts 1–5 | `retryMaxAttempts` in range | ☐ | |
| 6.4 | Retry delay 5–1440 minutes | `retryDelayMinutes` in range | ☐ | |
| 6.5 | Schedule ≥ 5 minutes future | `scheduledAt > now() + 5 min` | ☐ | |
| 6.6 | Schedule ≤ 365 days future | `scheduledAt < now() + 365 days` | ☐ | |

### Section 7: Safety Controls

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| 7.1 | Emergency stop functional | `OperationsService.emergencyStop` tested in staging | ☐ | |
| 7.2 | Emergency stop reason codes known | `EMERGENCY_STOP_REASON_CODES` reviewed | ☐ | |
| 7.3 | Campaign not already emergency stopped | `Campaign.emergencyStoppedAt IS NULL` | ☐ | |
| 7.4 | Campaign status = DRAFT | `Campaign.status = 'DRAFT'` | ☐ | |
| 7.5 | Dispatch guard authorization passes | `DispatchGuard.authorize` would return ok (preflight) | ☐ | |

### Section 8: Monitoring & Support Availability

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| 8.1 | Observability service running | API + Worker `ObservabilityService.isCollecting = true` | ☐ | |
| 8.2 | Alert rules configured and enabled | `AlertEvaluationService` rules loaded | ☐ | |
| 8.3 | Notification delivery tested | Test alert fired and received | ☐ | |
| 8.4 | Support personnel on-call | On-call schedule confirmed for campaign window | ☐ | |
| 8.5 | Support log process active | Pilot Support Log accessible | ☐ | |

---

## Campaign Approval Gate

**ALL mandatory requirements above must be ☐ VERIFIED before proceeding.**

| Approval | Role | Signature | Date/Time |
|----------|------|-----------|-----------|
| Preflight Verified | Campaign Operator | | |
| Consent Verified | Campaign Operator | | |
| Wallet Verified | Billing Role / Operator | | |
| Provider Ready | Operations | | |
| Monitoring Ready | Operations | | |
| Support Ready | Support Lead | | |
| **Final Execution Authorization** | **Platform Owner** | | |

**If any requirement is NOT VERIFIED → CAMPAIGN BLOCKED. Do not proceed.**

---

## Campaign Execution

### Launch Procedure

1. **Final confirmation** — All approvers confirmed
2. **Campaign launch** — Operator calls `POST /organizations/{orgId}/campaigns/{campaignId}/launch` (requires `campaign:launch` permission)
3. **Monitor dispatch** — Watch Operations Dashboard for:
   - Campaign status → ACTIVE
   - Dispatch reservations created
   - Call attempts queued
   - Provider callbacks received
4. **Record launch time** — In Pilot Acceptance Register and Support Log

### During Execution Monitoring

| Check | Frequency | Tool | Alert Threshold |
|-------|-----------|------|-----------------|
| Campaign status | Continuous | Operations Dashboard | Status ≠ ACTIVE |
| Queue depth | 30 sec | Observability metrics | Waiting > threshold |
| Provider success rate | 30 sec | ProviderMonitor | < 95% |
| Callback processing | 30 sec | CallbackWorker | Pending > threshold |
| Wallet balance | 5 min | Wallet projection | < estimated remaining |
| Emergency stop | Continuous | Dashboard + Audit | Any emergency stop |

---

## Post-Campaign Mandatory Verification

### Section A: Attempt & Delivery Status

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| A.1 | All attempts recorded | `CallAttempt` count = expected (recipients × attempts) | ☐ | |
| A.2 | Delivery status reconciled | `CallEvent` for each attempt, provider status mapped | ☐ | |
| A.3 | Failed calls reviewed | `CallAttempt.state = FAILED/BUSY/NO_ANSWER` analyzed | ☐ | |
| A.4 | Retry behavior correct | Redial attempts match `retryMaxAttempts`/`retryDelayMinutes` | ☐ | |
| A.5 | No orphaned attempts | Every attempt has `CallEvent` or reconciliation pending | ☐ | |

### Section B: Callback Reconciliation

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| B.1 | All provider callbacks received | `VoiceCallbackReceipt` count matches expected | ☐ | |
| B.2 | Callback signature verified | All receipts `verified = true` | ☐ | |
| B.3 | Tenant correlation correct | `VoiceCallbackBinding` links to correct `CallAttempt` | ☐ | |
| B.4 | Duplicate callbacks handled | `VoiceCallbackReceipt` unique constraint enforced | ☐ | |
| B.5 | Missing callbacks investigated | Pending receipts > threshold escalated | ☐ | |

### Section C: Failed Call Review

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| C.1 | Failure reasons categorized | `CallEvent.disposition` / `CallAttempt.state` grouped | ☐ | |
| C.2 | Provider errors vs network | `TelephonyErrorKind` analysis | ☐ | |
| C.3 | Suppressed/opt-out during campaign | Check `suppressedAt` during campaign window | ☐ | |
| C.4 | Action items for systemic failures | Document in Support Log if pattern found | ☐ | |

### Section D: Wallet Debit & Reversal Reconciliation

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| D.1 | Wallet debits match completed calls | `VoiceUsageEvent` count = answered/completed calls | ☐ | |
| D.2 | Debit amounts correct | `customerChargeMinor` matches pricing × duration | ☐ | |
| D.3 | Reversals for failed/duplicate | `VoiceUsageReversal` exists for each compensating event | ☐ | |
| D.4 | Ledger balance reconciled | `SUM(WalletEntry.amountMinor)` = expected post-campaign | ☐ | |
| D.5 | No duplicate debits | `WalletEntry.reference` unique per `VoiceUsageEvent` | ☐ | |

### Section E: Provider Expenditure

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| E.1 | Provider cost recorded | `VoiceUsageEvent.providerCostMinor` populated | ☐ | |
| E.2 | Cost within estimated budget | Total provider cost ≤ pre-campaign estimate | ☐ | |
| E.3 | Currency conversion correct | `providerCostCurrency` = UGX or conversion documented | ☐ | |
| E.4 | Expenditure logged for audit | Provider cost in `VoiceUsageEvent` + Support Log | ☐ | |

### Section F: Analytics Verification

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| F.1 | Campaign status = COMPLETED | `Campaign.status = 'COMPLETED'` | ☐ | |
| F.2 | Reporting data accurate | `/reports/campaign-status` matches actual | ☐ | |
| F.3 | Attempt-level data queryable | `CallAttempt` + `CallEvent` joins work | ☐ | |
| F.4 | Dashboard metrics match | Operations Dashboard shows correct counts | ☐ | |

### Section G: Resource Impact

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| G.1 | CPU/memory within baseline | Observability metrics during campaign | ☐ | |
| G.2 | Queue processed without backlog | `queue.waiting` returned to baseline | ☐ | |
| G.3 | No alert firings during campaign | AlertEvaluationService history | ☐ | |
| G.4 | Database connections stable | PostgreSQL connection count | ☐ | |

### Section H: Support Incidents

| # | Requirement | Verification Method | Status | Evidence Reference |
|---|-------------|---------------------|--------|-------------------|
| H.1 | All incidents logged | Pilot Support Log entries for campaign window | ☐ | |
| H.2 | Incidents resolved or escalated | Status = resolved or escalated per SLA | ☐ | |
| H.3 | No critical incidents unresolved | Severity=critical count = 0 | ☐ | |

---

## Final Campaign Outcome

| Field | Value |
|-------|-------|
| Campaign ID | |
| Organization | |
| Launch Time (UTC) | |
| Completion Time (UTC) | |
| Total Recipients | |
| Attempts Made | |
| Answered Calls | |
| Failed Calls | |
| Total Cost (UGX minor) | |
| Provider Cost (UGX minor) | |
| Wallet Balance After | |
| Reconciliation Status | ☐ Complete / ☐ Pending |
| Support Incidents | |
| Overall Result | ☐ SUCCESS / ☐ PARTIAL / ☐ FAILED |

---

## Post-Campaign Approval Gate

| Approval | Role | Signature | Date/Time |
|----------|------|-----------|-----------|
| Reconciliation Verified | Operations | | |
| Financial Verified | Billing / Finance | | |
| Analytics Verified | Campaign Operator | | |
| Support Closed | Support Lead | | |
| **Campaign Outcome Accepted** | **Platform Owner** | | |

---

## Checklist Usage Rules

1. **Fail Closed** — Any mandatory (☐) requirement not verified = campaign blocked
2. **Evidence Required** — Every verification must have an evidence reference (audit ID, metric snapshot, log entry)
3. **No Shortcuts** — Do not skip sections; do not approve based on "trust"
4. **Record Everything** — All timestamps, signatures, evidence references in Pilot Acceptance Register
5. **Escalate Blocks** — If a requirement cannot be verified, escalate to Platform Owner before proceeding

**This checklist is a control document. Incomplete checklists invalidate campaign authorization.**