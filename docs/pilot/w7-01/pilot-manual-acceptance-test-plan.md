# W7-01 Pilot Manual Acceptance Test Plan

## Purpose

Manual testing plan for production acceptance following approved deployment. Each test case must be executed and evidenced. **Do not fabricate successful test evidence.** Actual results remain blank until testing occurs.

---

## Test Execution Rules

1. **Authorized Operator Only** — Each test specifies required role
2. **Preconditions Must Be Met** — Do not skip setup
3. **Evidence Required** — Screenshot, log reference, or audit ID per test
4. **Pass/Fail Honest** — Record actual result, not expected
5. **Blockers Documented** — If cannot complete, record blocker and retry plan
6. **Retest Required** — Failed tests must be retested after fix

---

## Test Categories

| Category | Code | Tests |
|----------|------|-------|
| Organization Isolation | OI | 5 |
| Identity & Access | IA | 6 |
| Consent & Suppression | CS | 5 |
| Campaign Lifecycle | CL | 8 |
| Billing & Wallet | BW | 4 |
| Callback & Reconciliation | CR | 5 |
| Analytics & Reporting | AR | 3 |
| Resource Monitoring | RM | 4 |
| Support & Incidents | SI | 3 |
| Recovery Readiness | RR | 3 |
| **Total** | | **46** |

---

## Test Cases

### OI: Organization Isolation

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| OI-001 | Cross-tenant campaign access denied | 2 pilot orgs exist, user member of org A only | Pilot Org A Admin | 1. Sign in as Org A Admin<br>2. Attempt `GET /organizations/{orgB}/campaigns`<br>3. Attempt `GET /organizations/{orgB}/contacts` | 404 Not Found (not 403) for both | | | | | |
| OI-002 | Cross-tenant contact access denied | 2 pilot orgs, contacts in both | Pilot Org A Admin | 1. Sign in as Org A Admin<br>2. Attempt `GET /organizations/{orgB}/contacts` | 404 Not Found | | | | | |
| OI-003 | Cross-tenant audio access denied | Audio assets in both orgs | Pilot Org A Admin | 1. Sign in as Org A Admin<br>2. Attempt `GET /organizations/{orgB}/audio` | 404 Not Found | | | | | |
| OI-004 | Cross-tenant wallet access denied | Wallet entries in both orgs | Pilot Org A Billing | 1. Sign in as Org A Billing<br>2. Attempt `GET /organizations/{orgB}/billing` | 404 Not Found | | | | | |
| OI-005 | Membership prevents cross-org role confusion | User member of Org A (ADMIN) and Org B (VIEWER) | Platform Owner | 1. Sign in as user<br>2. Check `/me` permissions per org<br>3. Attempt Org A action in Org B context | Permissions match role per org; no cross-org leakage | | | | | |

### IA: Identity & Access

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| IA-001 | Admin invitation delivery | Email transport configured, org exists | Platform Owner | 1. Create invitation via API/console<br>2. Verify email received<br>3. Click link, activate account | Invitation email delivered; activation succeeds; membership created | | | | | |
| IA-002 | Invitation token single-use | Invitation created, not yet accepted | Pilot Admin | 1. Accept invitation via link<br>2. Attempt second acceptance with same token | First succeeds; second fails with `invalid_or_expired_token` | | | | | |
| IA-003 | Invitation expiry enforced | Invitation created >7 days ago | Pilot Admin | 1. Attempt activation with expired token | Fails with `invalid_or_expired_token` | | | | | |
| IA-004 | Password policy enforced | Activation flow | Pilot Admin | 1. Attempt activation with password <12 chars<br>2. Attempt with password >200 chars | Both rejected with appropriate error | | | | | |
| IA-005 | Session management | Valid account | Pilot Admin | 1. Sign in<br>2. Verify session cookie set (HttpOnly, Secure, SameSite=Lax)<br>3. Wait 24h inactivity<br>4. Verify session expired | Session created with secure flags; expires after 24h inactivity | | | | | |
| IA-006 | CSRF protection on mutations | Valid session | Pilot Admin | 1. Attempt `POST /organizations/{org}/invitations` without CSRF token<br>2. Attempt with valid token | Without token: 403; With token: succeeds | | | | | |

### CS: Consent & Suppression

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| CS-001 | Contact without consent excluded from preflight | Org with contacts: some with consent, some without | Campaign Manager | 1. Create contact without `voiceConsentAt`<br>2. Add to group<br>3. Create campaign with group<br>4. Run preflight | `eligibleContactCount` excludes non-consented contact | | | | | |
| CS-002 | Suppressed contact excluded from preflight | Contact with `suppressedAt` set | Campaign Manager | 1. Suppress contact in group<br>2. Run preflight | `eligibleContactCount` excludes suppressed contact | | | | | |
| CS-003 | Consent purpose mismatch excluded | Contact consent purpose ≠ campaign use case | Campaign Manager | 1. Contact consented for "payment_notifications"<br>2. Campaign use case "appointment_reminders"<br>3. Run preflight | `eligibleContactCount` excludes mismatched contact | | | | | |
| CS-004 | Opt-out via DTMF suppresses contact | Campaign executed, recipient presses 9 | Platform Operations | 1. Execute test campaign<br>2. Recipient presses 9 during call<br>3. Verify `suppressedAt` set | Contact `suppressedAt` populated; excluded from future campaigns | | | | | |
| CS-005 | Phone change blocked with consent/suppression | Contact with consent or suppression | Campaign Manager | 1. Attempt to change contact phone via API<br>2. Verify rejection | 409 `contact_phone_change_restricted` | | | | | |

### CL: Campaign Lifecycle

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| CL-001 | Campaign creation (DRAFT) | Org exists, audio asset exists, group exists | Campaign Manager | 1. `POST /campaigns` with valid data<br>2. Verify response | 201 Created; status=DRAFT; all fields echoed | | | | | |
| CL-002 | Campaign preflight validation | Campaign in DRAFT | Campaign Manager | 1. `POST /campaigns/{id}/preflight`<br>2. Verify all checks | Returns `valid: true/false` with issues array | | | | | |
| CL-003 | Campaign launch (DRAFT → ACTIVE) | Preflight valid, wallet funded | Campaign Manager | 1. `POST /campaigns/{id}/launch`<br>2. Verify status | 200 OK; status=ACTIVE; scheduledAt respected | | | | | |
| CL-004 | Campaign launch blocked if preflight invalid | Preflight has issues | Campaign Manager | 1. Attempt launch without fixing preflight | 409 Conflict: `campaign_not_editable` or validation error | | | | | |
| CL-005 | Campaign launch blocked if wallet insufficient | Wallet balance < estimated cost | Campaign Manager | 1. Attempt launch | 409 Conflict or dispatch guard blocks | | | | | |
| CL-006 | Emergency stop by Platform Operations | Campaign ACTIVE | Platform Operations | 1. `POST /platform/operations/orgs/{org}/campaigns/{id}/emergency-stop`<br>2. Verify status | 200 OK; status=PAUSED; `emergencyStoppedAt` set; audit recorded | | | | | |
| CL-007 | Emergency stop idempotent | Campaign already emergency stopped | Platform Operations | 1. Execute emergency stop again | Returns `already_stopped`; no duplicate audit | | | | | |
| CL-008 | Campaign completion | Campaign executed fully | System (automatic) | 1. Wait for dispatch completion<br>2. Verify status | Status=COMPLETED; `completedAt` set | | | | | |

### BW: Billing & Wallet

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| BW-001 | Top-up request creation | Org exists, Billing role | Billing User | 1. `POST /billing/top-up` with amount, idempotency key<br>2. Verify request | 201 Created; `TopUpRequest` status=PENDING | | | | | |
| BW-002 | Wallet credit via ledger entry | Top-up request exists | Platform Owner | 1. Insert `WalletEntry` with positive amount<br>2. Verify balance | Balance = SUM(amount_minor) includes new entry | | | | | |
| BW-003 | Campaign debit creates ledger entry | Campaign executed, calls answered | System (callback) | 1. Execute campaign with answered calls<br>2. Verify `VoiceUsageEvent` + `WalletEntry` | Debit entry created; `customerChargeMinor` matches pricing | | | | | |
| BW-004 | Reversal creates credit entry | VoiceUsageEvent exists | System (reversal) | 1. Trigger reversal (e.g., duplicate charge)<br>2. Verify `VoiceUsageReversal` + credit `WalletEntry` | Credit entry created; balance corrected | | | | | |

### CR: Callback & Reconciliation

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| CR-001 | Provider callback received and recorded | Africa's Talking production active, campaign executing | System (callback) | 1. Provider sends callback<br>2. Verify `VoiceCallbackReceipt` created | Receipt created with `status=pending` | | | | | |
| CR-002 | Callback signature verification | Callback received | System (callback) | 1. Send callback with valid signature<br>2. Send callback with invalid signature | Valid: processed; Invalid: rejected, logged | | | | | |
| CR-003 | Callback deduplication | Duplicate callback sent | System (callback) | 1. Send same callback twice (same event key)<br>2. Verify receipt count | Only 1 receipt created (unique constraint) | | | | | |
| CR-004 | Tenant correlation correct | Callback for org A attempt | System (callback) | 1. Verify `VoiceCallbackBinding` links to correct org/attempt | Binding `organizationId` matches callback org | | | | | |
| CR-005 | Reconciliation resolves pending | CallAttempt with pending reconciliation | System (reconciliation) | 1. Run reconciliation job<br>2. Verify `CallInitiationReconciliation` status | Status=CONFIRMED or FAILED_BEFORE_PROVIDER; `reconciliationRequired=false` | | | | | |

### AR: Analytics & Reporting

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| AR-001 | Campaign status report accurate | Campaigns in various states | Campaign Manager | 1. `GET /reports/campaign-status`<br>2. Compare with actual campaigns | Counts match: draft, active, completed | | | | | |
| AR-002 | Campaign detail includes execution data | Campaign completed | Campaign Manager | 1. `GET /campaigns/{id}`<br>2. Verify fields | Includes `emergencyStoppedAt`, `dispatchState`, audience groups | | | | | |
| AR-003 | Operations dashboard shows pilot metrics | Observability deployed | Platform Operations | 1. Access `/admin` Operations Dashboard<br>2. Verify metrics displayed | CPU, memory, disk, queue, alerts visible | | | | | |

### RM: Resource Monitoring

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| RM-001 | Host metrics collected | Observability service running | Platform Operations | 1. Check `ObservabilityService.state.samples`<br>2. Verify host metrics present | `host.cpuPercent`, `host.memoryUsedPercent`, `host.diskFreePercent` populated | | | | | |
| RM-002 | Provider metrics collected | Africa's Talking active | Platform Operations | 1. Check `provider.africastalking.*` samples | Total requests, success rate, failures, health status populated | | | | | |
| RM-003 | Alert evaluation functional | Alert rules configured | Platform Operations | 1. Trigger test alert (e.g., CPU threshold)<br>2. Verify evaluation | Alert fires, notification sent (if configured) | | | | | |
| RM-004 | Baseline measurements recorded | 7-day pre-pilot monitoring | Platform Operations | 1. Review Monitoring Checklist<br>2. Verify baselines documented | All checklist baselines have values | | | | | |

### SI: Support & Incidents

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| SI-001 | Support log entry creation | Support log accessible | Support | 1. Create entry per template<br>2. Verify all mandatory fields | Entry created with reference ID | | | | | |
| SI-002 | Support diagnostics access | SUPPORT_ADMIN role, org exists | Platform Support | 1. Access `/platform/support/customers/{orgId}`<br>2. Verify diagnostics data | Organization, members, campaigns, wallet, audit visible | | | | | |
| SI-003 | Escalation path tested | Critical alert or incident | Support Lead | 1. Simulate critical incident<br>2. Follow escalation matrix<br>3. Verify contacts notified | Escalation executed per matrix | | | | | |

### RR: Recovery Readiness

| Test ID | Objective | Preconditions | Authorized Operator | Steps | Expected Result | Actual Result | Evidence Ref | Pass/Fail | Blocker | Retest |
|---------|-----------|---------------|---------------------|-------|-----------------|---------------|--------------|-----------|---------|--------|
| RR-001 | Backup completes successfully | Backup configured, storage accessible | Platform Owner | 1. Trigger backup manually<br>2. Verify completion | Backup encrypted, uploaded, manifest created | | | | | |
| RR-002 | Restore drill executes (verify-only) | Backup exists, isolated environment | Platform Owner | 1. Run restore in verify-only mode<br>2. Verify integrity checks | SHA256 verified, pg_restore reads archive | | | | | |
| RR-003 | Wallet/campaign integrity post-restore | Restored database | Platform Owner | 1. Verify wallet balances match pre-restore<br>2. Verify campaign records intact | All ledger entries present; campaign states preserved | | | | | |

---

## Test Execution Tracker

| Test ID | Status | Executed By | Date | Evidence | Blocker | Retest Date | Retest Result |
|---------|--------|-------------|------|----------|---------|-------------|---------------|
| OI-001 | ☐ Not Started | | | | | | |
| OI-002 | ☐ Not Started | | | | | | |
| OI-003 | ☐ Not Started | | | | | | |
| OI-004 | ☐ Not Started | | | | | | |
| OI-005 | ☐ Not Started | | | | | | |
| IA-001 | ☐ Not Started | | | | | | |
| IA-002 | ☐ Not Started | | | | | | |
| IA-003 | ☐ Not Started | | | | | | |
| IA-004 | ☐ Not Started | | | | | | |
| IA-005 | ☐ Not Started | | | | | | |
| IA-006 | ☐ Not Started | | | | | | |
| CS-001 | ☐ Not Started | | | | | | |
| CS-002 | ☐ Not Started | | | | | | |
| CS-003 | ☐ Not Started | | | | | | |
| CS-004 | ☐ Not Started | | | | | | |
| CS-005 | ☐ Not Started | | | | | | |
| CL-001 | ☐ Not Started | | | | | | |
| CL-002 | ☐ Not Started | | | | | | |
| CL-003 | ☐ Not Started | | | | | | |
| CL-004 | ☐ Not Started | | | | | | |
| CL-005 | ☐ Not Started | | | | | | |
| CL-006 | ☐ Not Started | | | | | | |
| CL-007 | ☐ Not Started | | | | | | |
| CL-008 | ☐ Not Started | | | | | | |
| BW-001 | ☐ Not Started | | | | | | |
| BW-002 | ☐ Not Started | | | | | | |
| BW-003 | ☐ Not Started | | | | | | |
| BW-004 | ☐ Not Started | | | | | | |
| CR-001 | ☐ Not Started | | | | | | |
| CR-002 | ☐ Not Started | | | | | | |
| CR-003 | ☐ Not Started | | | | | | |
| CR-004 | ☐ Not Started | | | | | | |
| CR-005 | ☐ Not Started | | | | | | |
| AR-001 | ☐ Not Started | | | | | | |
| AR-002 | ☐ Not Started | | | | | | |
| AR-003 | ☐ Not Started | | | | | | |
| RM-001 | ☐ Not Started | | | | | | |
| RM-002 | ☐ Not Started | | | | | | |
| RM-003 | ☐ Not Started | | | | | | |
| RM-004 | ☐ Not Started | | | | | | |
| SI-001 | ☐ Not Started | | | | | | |
| SI-002 | ☐ Not Started | | | | | | |
| SI-003 | ☐ Not Started | | | | | | |
| RR-001 | ☐ Not Started | | | | | | |
| RR-002 | ☐ Not Started | | | | | | |
| RR-003 | ☐ Not Started | | | | | | |

---

## Acceptance Criteria

**Pilot Organization Accepted** when:
- [ ] All test cases for that org = PASS
- [ ] No open critical/high blockers
- [ ] Campaign execution checklist complete for ≥1 campaign
- [ ] Financial reconciliation complete
- [ ] Monitoring evidence collected
- [ ] Support log reviewed
- [ ] Feedback collected
- [ ] Platform Owner signs Final Acceptance in Register

**Overall W7-01 Accepted** when:
- [ ] 3–5 pilot organizations = ACCEPTED
- [ ] All acceptance criteria met per org
- [ ] Owner approves final acceptance

---

## Notes

- Tests requiring production infrastructure (email, Africa's Talking, backup) marked as dependent on configuration
- Tests can be executed in any order within category
- Failed tests block acceptance until retest PASS
- Evidence references must be concrete (audit ID, log line, screenshot file, metric snapshot)
- This plan is executed **after** approved production deployment