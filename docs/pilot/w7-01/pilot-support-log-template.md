# W7-01 Pilot Support Log Template

## Purpose

Operational support register for pilot organization issues. This template defines the structure for recording, tracking, and resolving support incidents during the pilot period.

**Important**: Actual support records must be stored in an approved access-controlled location outside the source repository (e.g., encrypted database, access-controlled spreadsheet, ticketing system). This template documents the required fields and process only.

---

## Support Log Entry Structure

| Field | Type | Required | Description | Example |
|-------|------|----------|-------------|---------|
| **Support Reference** | String (UUID) | ✅ | Unique identifier for this support case | `SUP-2026-001234` |
| **Pilot Organization Identifier** | String | ✅ | Pilot ID from Acceptance Register | `PILOT-001` |
| **Date & Time (UTC)** | ISO 8601 | ✅ | When issue was reported/logged | `2026-12-01T14:30:00Z` |
| **Issue Category** | Enum | ✅ | Primary classification (see categories below) | `campaigns` |
| **Issue Description** | Text | ✅ | Detailed description without sensitive data | "Campaign preflight fails: no eligible contacts" |
| **Severity** | Enum | ✅ | Impact level (see severity levels below) | `high` |
| **Assigned Responsibility** | String | ✅ | Person/role responsible for resolution | `ops-admin-01` |
| **Current Status** | Enum | ✅ | Current state (see status values below) | `in_progress` |
| **Escalation Path** | Text | ⭕ | Escalation contacts if SLA breached | "Platform Owner → Technical Lead" |
| **Resolution** | Text | ⭕ | Description of fix/workaround | "Contact group had all suppressed contacts; added consented contacts" |
| **Resolution Time (UTC)** | ISO 8601 | ⭕ | When issue was resolved | `2026-12-01T16:45:00Z` |
| **Follow-up Required** | Boolean | ⭕ | Whether post-resolution action needed | `true` |
| **Follow-up Action** | Text | ⭕ | Description of follow-up | "Verify consent collection process with pilot org" |
| **Evidence Reference** | String | ⭕ | Link to logs, screenshots, audit trails | `audit:org-123:event-456` |
| **Related Campaign** | String | ⭕ | Campaign ID if applicable | `campaign-abc-123` |
| **Related Recipient Count** | Integer | ⭕ | Number of recipients affected | `0` |

---

## Support Categories

| Category Code | Category Name | Description | Typical Examples |
|---------------|---------------|-------------|------------------|
| `onboarding` | Onboarding | Account activation, invitation, initial access | Invitation expired, activation failed, email not received |
| `authentication` | Authentication | Sign-in, session, password, MFA | Forgotten password, session expired, lockout |
| `permissions` | Permissions & Roles | Role assignment, access denied, delegation | Cannot create campaign, invitation button missing |
| `campaigns` | Campaign Management | Creation, preflight, approval, execution | Preflight fails, campaign stuck, emergency stop |
| `audio` | Audio Management | Upload, recording, TTS, playback | Upload fails, TTS error, audio not found |
| `telephony` | Telephony/Voice | Call placement, provider errors, callbacks | Calls not connecting, provider timeout, callback mismatch |
| `billing` | Billing & Wallet | Top-up, balance, ledger, invoices | Top-up not credited, balance incorrect |
| `consent` | Consent & Suppression | Consent recording, opt-out, suppression | Consent not recognized, suppression not working |
| `performance` | Performance | Latency, timeouts, queue delays | API slow, campaign dispatch delayed |
| `security` | Security | Unauthorized access, data exposure, audit | Suspicious login, audit anomaly |

---

## Severity Levels

**Note**: The following severity-based response and resolution SLAs are **proposed operational values pending approval**. Where no approved SLA exists in authoritative project documentation, these values are marked as pending approval.

| Severity | Code | Definition | Response SLA | Resolution SLA |
|----------|------|------------|--------------|----------------|
| **Critical** | `critical` | Production campaign failing, data loss, security breach, multiple orgs affected | 15 minutes ⚠️ *Pending approval* | 2 hours ⚠️ *Pending approval* |
| **High** | `high` | Single org campaign blocked, core feature unavailable, compliance risk | 1 hour ⚠️ *Pending approval* | 8 hours ⚠️ *Pending approval* |
| **Medium** | `medium` | Degraded performance, non-critical feature issue, single user affected | 4 hours ⚠️ *Pending approval* | 24 hours ⚠️ *Pending approval* |
| **Low** | `low` | Cosmetic issue, documentation gap, enhancement request | 24 hours ⚠️ *Pending approval* | 5 business days ⚠️ *Pending approval* |

---

## Status Values

| Status | Code | Description |
|--------|------|-------------|
| **New** | `new` | Logged, not yet triaged |
| **Triaged** | `triaged` | Categorized, assigned, severity set |
| **In Progress** | `in_progress` | Actively being investigated/resolved |
| **Waiting on Customer** | `waiting_customer` | Need info/action from pilot org |
| **Waiting on Platform** | `waiting_platform` | Need platform change/deployment |
| **Resolved** | `resolved` | Fix implemented, verified |
| **Closed** | `closed` | Confirmed by pilot org, no further action |
| **Cancelled** | `cancelled` | Duplicate, invalid, or withdrawn |

---

## Escalation Matrix

| Severity | Level 1 (0-50% SLA) | Level 2 (50-100% SLA) | Level 3 (SLA Breached) |
|----------|---------------------|----------------------|------------------------|
| Critical | Assigned Owner | Platform Owner + Technical Lead | Platform Owner + Crisis Channel |
| High | Assigned Owner | Operations Lead | Platform Owner |
| Medium | Assigned Owner | Team Lead | Operations Lead |
| Low | Assigned Owner | — | Team Lead |

---

## SLA Tracking

| Metric | Target | Measurement |
|--------|--------|-------------|
| First Response Time | Per severity SLA | Timestamp diff: created → first assignment |
| Resolution Time | Per severity SLA | Timestamp diff: created → resolved |
| Escalation Rate | < 10% | Escalated / Total |
| Reopen Rate | < 5% | Reopened / Closed |
| Customer Satisfaction | > 4/5 | Post-resolution survey |

---

## Data Handling Rules

### DO Include
- Pilot organization identifier (PILOT-XXX)
- Category, severity, status
- Technical description without PII
- Audit event references (by ID only)
- Campaign IDs
- Timestamps
- Resolution summary

### DO NOT Include
- **Credentials** (API keys, passwords, tokens)
- **Recipient phone numbers** (use count only)
- **Recipient names/emails**
- **Full audit event metadata** (reference by ID)
- **Provider callback payloads** (reference by receipt ID)
- **Internal stack traces** (reference by error ID)
- **Personal opinions** about pilot org

---

## Example Entries

### Example 1: Onboarding — Invitation Expired
```
Support Reference: SUP-2026-001234
Pilot Organization: PILOT-001
Date & Time: 2026-12-01T14:30:00Z
Category: onboarding
Severity: medium
Description: Designated administrator reports invitation link expired before activation. Original invitation sent 2026-11-24.
Assigned: support-01
Status: resolved
Escalation: N/A
Resolution: Re-invited administrator with new token. Invitation ID inv-abc-123 revoked, new invitation inv-def-456 sent.
Resolution Time: 2026-12-01T15:10:00Z
Follow-up: false
Evidence: audit:org-pilot-001:invitation.revoked, audit:org-pilot-001:invitation.created
```

### Example 2: Campaigns — Preflight Fails (No Eligible Contacts)
```
Support Reference: SUP-2026-001235
Pilot Organization: PILOT-002
Date & Time: 2026-12-02T09:15:00Z
Category: campaigns
Severity: high
Description: Campaign preflight returns valid=false, issues=[{code: no_eligible_contacts}]. Campaign: cmp-xyz-789.
Assigned: ops-admin-01
Status: in_progress
Escalation: Platform Owner (if not resolved in 4h)
Resolution: TBD
Evidence: preflight:cmp-xyz-789, contacts:group-grp-456
```

### Example 3: Telephony — Provider Callback Mismatch
```
Support Reference: SUP-2026-001236
Pilot Organization: PILOT-003
Date & Time: 2026-12-03T11:00:00Z
Category: telephony
Severity: critical
Description: Callback received for session ID not in VoiceCallbackBinding. Provider: africastalking. 5 callbacks affected in last hour.
Assigned: ops-admin-02
Status: triaged
Escalation: Platform Owner + Technical Lead (immediate)
Resolution: TBD
Evidence: callback_receipt:africastalking:session-abc, binding:missing
```

---

## Support Log Storage Requirements

| Requirement | Specification |
|-------------|---------------|
| **Access Control** | Role-based: Support, Operations, Platform Owner only |
| **Encryption at Rest** | AES-256 (database) or age (file) |
| **Encryption in Transit** | TLS 1.3 |
| **Retention** | 3 years post-pilot |
| **Audit Trail** | All modifications logged (who, when, what) |
| **Backup** | Included in platform backup (encrypted) |
| **Export** | CSV/JSON for regulatory requests |

---

## Integration with Platform Systems

| Platform System | Integration Point |
|-----------------|-------------------|
| **SupportService (read-only)** | Diagnostics lookup via `/platform/support/customers/{orgId}` |
| **Audit Events** | Reference by `SecurityAuditEvent.id` |
| **Operations Dashboard** | Campaign emergency stop status |
| **Observability** | Alert correlation (link support ref to alert) |
| **Callback Receipts** | Reference by `VoiceCallbackReceipt.id` |

---

## Weekly Support Review

**Participants**: Platform Owner, Operations Lead, Support Lead
**Frequency**: Weekly during pilot
**Agenda**:
1. New issues by category/severity
2. SLA compliance review
3. Open critical/high issues
4. Trend analysis (recurring categories)
5. Process improvements
6. Pilot org feedback summary

**Output**: Review minutes + action items in Pilot Acceptance Register