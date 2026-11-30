# W7-01 Pilot Onboarding Runbook

## Purpose

Operational procedure for controlled onboarding of 3–5 pilot organizations using existing Truevine Voice platform capabilities. No application code changes required.

## Scope

- **Target**: 3 pilot organizations (PILOT-001 through PILOT-003), controlled expansion to maximum 5 (PILOT-004, PILOT-005)
- **Method**: Existing organization provisioning, invitation, and RBAC workflows
- **Authorization**: Platform Owner approval required at each stage
- **Documentation**: All actions recorded in Pilot Acceptance Register

---

## Phase 1: Pilot Organization Selection

### 1.1 Eligibility Criteria

| Criterion | Requirement | Verification |
|-----------|-------------|--------------|
| Legal entity | Registered organization in Uganda | Certificate of incorporation |
| Contact authorization | Designated authorized representative | Signed authorization letter |
| Use case alignment | Approved campaign purpose (see §1.3) | Use case review |
| Recipient consent | Lawful basis to contact recipients | Consent evidence review |
| Technical capacity | Ability to receive email invitations | Email domain verification |
| Compliance | Uganda communications regulations | Legal review |

### 1.2 Selection Process

1. Product/QA identifies candidate organizations
2. Platform Owner reviews and approves shortlist
3. Legal reviews compliance and consent basis
4. Operations confirms monitoring/support capacity
5. Final approval recorded in Pilot Acceptance Register

### 1.3 Approved Campaign Use Cases (Initial Pilot)

| Use Case | Description | Max Recipients | Max Concurrent |
|----------|-------------|----------------|----------------|
| Appointment reminders | Healthcare/clinic appointment notifications | 100/campaign | 2 |
| Payment notifications | Utility/billing due reminders | 200/campaign | 3 |
| Service alerts | Infrastructure outage notifications | 500/campaign | 1 |

**Expansion**: Additional use cases require separate Platform Owner approval.

---

## Phase 2: Organization Creation & Provisioning

### 2.1 Platform-Level Organization Creation

**Operator**: Platform Owner (or delegated OPERATIONS_ADMIN)

**Procedure**:
1. Access platform admin console at `/admin`
2. Navigate to Operations → Organizations
3. Create organization record:
   - **Slug**: `pilot-001` through `pilot-005` (lowercase, hyphenated)
   - **Name**: Legal organization name
   - **Status**: ACTIVE (default)
4. Record creation in Pilot Acceptance Register with timestamp

**API Equivalent** (if needed):
```bash
# Requires PLATFORM_OWNER or OPERATIONS_ADMIN session
POST /platform/operations/organizations
{
  "slug": "pilot-001",
  "name": "Pilot Organization One Ltd"
}
```

### 2.2 Audio Quota Configuration

Default quotas apply (per `OrganizationAudioQuota`):
- Max total: 50 MB
- Max single file: 10 MB
- Max files: 100

Adjust if pilot use case requires more (Platform Owner approval).

---

## Phase 3: Administrator Invitation & Activation

### 3.1 Designated Administrator

Each pilot organization must designate **one** Organization Administrator (initial OWNER role).

**Information Required**:
- Full name
- Email address (corporate, not personal)
- Phone number (for verification)
- Signed acceptance of pilot terms

### 3.2 Invitation Process

**Operator**: Platform Owner or Platform Administrator

**Procedure**:
1. In admin console or via API, create invitation:
   ```bash
   POST /organizations/{organizationId}/invitations
   {
     "email": "admin@pilot-org.example.com",
     "role": "OWNER",
     "reason": "Pilot onboarding - PILOT-001 designated administrator"
   }
   ```
2. System generates secure token, emails invitation link
3. Invitation expires in 7 days (configurable `INVITATION_TTL_MS`)
4. Record invitation ID and expiry in Pilot Acceptance Register

### 3.3 Administrator Activation

**Actor**: Designated administrator (receives email)

**Procedure**:
1. Click invitation link → `/accept-invite?token=<token>`
2. Sign in or create account:
   - If existing account: `POST /invitations/accept` with session
   - If new account: `POST /invitations/activate` with token + password (min 12 chars)
3. System creates membership with OWNER role
4. Administrator signs in at `/app` (customer web app)
5. Record activation timestamp in Pilot Acceptance Register

**Verification**:
- Administrator can access organization dashboard
- Administrator sees OWNER permissions in `/me` response
- Administrator can invite additional users

---

## Phase 4: User Permissions & Organization Isolation

### 4.1 Role Assignment (by Organization OWNER)

| Role | Permissions | Typical Assignee |
|------|-------------|------------------|
| OWNER | All org permissions + ownership transfer | Designated admin |
| ADMIN | Member mgmt, campaigns, audio, contacts, reporting | Operations lead |
| CAMPAIGN_MANAGER | Campaigns, audio, contacts, reporting | Campaign operators |
| BILLING | Wallet, billing, top-up requests | Finance contact |
| VIEWER | Read-only: campaigns, audio, reporting | Stakeholders |

### 4.2 Isolation Verification

**Automatic Guarantees** (enforced by schema and guards):
- Composite primary keys lead with `organization_id` (ADR 0006)
- All tenant queries scoped to organization from validated path
- Membership required for any organization-scoped route
- Campaign, contact, audio, wallet queries filtered by organization
- Cross-tenant access returns 404, not 403 (no enumeration)

**Manual Verification** (during onboarding):
1. Administrator creates test campaign
2. Verify campaign not visible in other pilot orgs
3. Verify contacts not shared across orgs
4. Verify wallet balances isolated
5. Record verification in Pilot Acceptance Register

---

## Phase 5: Training & Orientation

### 5.1 Required Training Topics

| Topic | Duration | Format | Verification |
|-------|----------|--------|--------------|
| Account activation & secure login | 15 min | Live/recorded | Admin signs in |
| User management & roles | 20 min | Live/recorded | Admin invites test user |
| Contact management & consent | 30 min | Live + guide | Admin adds test contact with consent |
| Audio preparation (recording/TTS) | 20 min | Live/recorded | Admin uploads test audio |
| Campaign creation workflow | 30 min | Live + guide | Admin creates draft campaign |
| Wallet & billing overview | 15 min | Guide | Admin views wallet (empty) |
| Campaign approval & execution | 20 min | Live + guide | Admin runs preflight |
| Support request process | 10 min | Guide | Admin submits test ticket |
| Responsible usage & compliance | 20 min | Guide + quiz | Signed acknowledgment |

### 5.2 Training Delivery

- **Platform**: Video conference (recorded) + written guide (`pilot-training-guide.md`)
- **Schedule**: Within 5 business days of administrator activation
- **Attendance**: Mandatory for designated administrator; optional for additional users
- **Record**: Attendance and completion recorded in Pilot Acceptance Register

---

## Phase 6: Wallet Preparation

### 6.1 Initial Wallet State

- New organizations start with **zero balance** (empty ledger)
- No credit is extended for pilot campaigns
- All campaigns must be pre-funded

### 6.2 Top-Up Process (Pilot)

1. Administrator creates top-up request:
   ```bash
   POST /organizations/{organizationId}/billing/top-up
   {
     "amountMinor": 500000,  # UGX 5,000.00
     "currency": "UGX",
     "idempotencyKey": "pilot-001-topup-001"
   }
   ```
2. Request recorded as `TopUpRequest` (PENDING)
3. **Payment collection not integrated** — Platform Owner manually credits wallet via ledger entry
4. Platform Owner creates `WalletEntry` (append-only):
   ```sql
   INSERT INTO wallet_entries (organization_id, id, amount_minor, currency, reference, description)
   VALUES ('{orgId}', gen_random_uuid(), 500000, 'UGX', 'pilot-001-topup-001', 'Pilot initial funding');
   ```
5. Administrator verifies balance in `/app/billing`

### 6.3 Pilot Funding Limits

| Pilot | Initial Funding | Max Campaign Cost | Replenishment |
|-------|-----------------|-------------------|---------------|
| PILOT-001 | UGX 50,000 | UGX 10,000/campaign | On request |
| PILOT-002 | UGX 50,000 | UGX 10,000/campaign | On request |
| PILOT-003 | UGX 50,000 | UGX 10,000/campaign | On request |

---

## Phase 7: Campaign Preparation

### 7.1 Audio Asset Preparation

1. Administrator prepares message audio:
   - **Recording**: Upload WAV/MP3 via `/app/audio` (max 10 MB)
   - **TTS**: Enter text, select voice via `/app/audio/tts`
2. Audio stored in organization-scoped storage (PostgreSQL BYTEA or S3)
3. Audio asset ID recorded for campaign use

### 7.2 Contact & Consent Preparation

1. Administrator adds contacts via `/app/contacts`:
   - Phone (E.164, e.g., `+256700123456`)
   - Email (optional)
   - **Voice consent required**: Timestamp, source, purpose, evidence reference
2. Create contact group(s) via `/app/contact-groups`
3. Add contacts to group(s)
4. Verify eligible count via campaign preflight

### 7.3 Campaign Creation

1. Administrator creates campaign (DRAFT):
   ```bash
   POST /organizations/{organizationId}/campaigns
   {
     "name": "Pilot-001 Appointment Reminders - Week 1",
     "audioAssetId": "{audioAssetId}",
     "scheduledAt": "2026-12-01T09:00:00Z",
     "retryMaxAttempts": 3,
     "retryDelayMinutes": 60,
     "audienceGroupIds": ["{groupId}"]
   }
   ```
2. Campaign saved as DRAFT — no execution, no recipients created
3. Preflight validation:
   ```bash
   POST /organizations/{organizationId}/campaigns/{campaignId}/preflight
   ```
4. Verify preflight returns `valid: true` with eligible contacts > 0

---

## Phase 8: Support Arrangements

### 8.1 Support Contacts

| Role | Contact | Channel | Escalation |
|------|---------|---------|------------|
| Pilot Org Admin | Designated per org | Email + in-app | Platform Owner |
| Platform Support | operations@truevinevoice.example.com | Email + dashboard | Platform Owner |
| Technical Emergency | oncall@truevinevoice.example.com | Phone + Slack | Platform Owner |
| Security Incident | security@truevinevoice.example.com | Encrypted email | Platform Owner |

### 8.2 Support Log Process

1. Pilot org reports issue via email or in-app (future)
2. Support creates entry in **Pilot Support Log** (external, access-controlled)
3. Support categorizes, assigns severity, assigns owner
4. Resolution tracked to completion
5. Log referenced in Pilot Acceptance Register

**Template**: See `pilot-support-log-template.md`

---

## Phase 9: Pilot Suspension & Withdrawal

### 9.1 Suspension (Platform-Initiated)

**Triggers**:
- Safety/security incident
- Compliance violation
- Resource exhaustion
- Week 6 dependency failure

**Procedure**:
1. Platform Owner or OPERATIONS_ADMIN suspends organization:
   ```sql
   UPDATE organizations SET suspended_at = NOW() WHERE slug = 'pilot-001';
   ```
2. All organization-scoped write operations blocked (guards check `suspendedAt`)
3. Active campaigns emergency-stopped
4. Notification sent to pilot org administrator
5. Recorded in Pilot Acceptance Register and Support Log

### 9.2 Withdrawal (Org-Initiated)

**Procedure**:
1. Pilot org administrator requests withdrawal via support
2. Platform Owner confirms:
   - No active campaigns
   - Wallet balance zero or refunded
   - Consent records retained per policy
3. Organization suspended (as above)
4. Final feedback collected
5. Recorded in Pilot Acceptance Register

### 9.3 Data Retention

| Data Type | Retention | Disposal |
|-----------|-----------|----------|
| Audit events | 7 years | Anonymize |
| Wallet ledger | 7 years | Retain (financial record) |
| Campaign records | 3 years | Anonymize |
| Contact data | Per consent | Delete on withdrawal |
| Audio assets | 1 year post-pilot | Delete |
| Support logs | 3 years | Anonymize |

---

## Phase 10: Completion & Feedback

### 10.1 Completion Criteria

- Minimum 1 real campaign executed successfully
- Campaign results reconciled (callbacks, wallet, provider)
- No critical safety/security incidents
- Pilot org provides feedback
- Platform Owner approves completion

### 10.2 Feedback Collection

| Area | Method | Questions |
|------|--------|-----------|
| Onboarding experience | Survey + interview | Ease, clarity, time |
| Platform usability | Survey + observation | Task completion, pain points |
| Campaign effectiveness | Metrics + interview | Delivery rate, recipient response |
| Support responsiveness | Survey | Time to resolution, quality |
| Compliance confidence | Interview | Consent process, data handling |
| Overall satisfaction | NPS + interview | Would recommend? |

### 10.3 Final Acceptance Register Entry

Record for each pilot organization:
- Final status: COMPLETED / WITHDRAWN / SUSPENDED
- Campaigns executed: count + details
- Financial reconciliation: complete
- Monitoring evidence: attached
- Support issues: summary
- Feedback: summary + artifacts
- Owner approval: signature + date

---

## Pilot Identifiers (Placeholders)

| Pilot ID | Organization Slug | Status | Use Case |
|----------|-------------------|--------|----------|
| PILOT-001 | `pilot-001` | Identified | Appointment reminders |
| PILOT-002 | `pilot-002` | Identified | Payment notifications |
| PILOT-003 | `pilot-003` | Identified | Service alerts |
| PILOT-004 | `pilot-004` | Reserved | TBD (expansion) |
| PILOT-005 | `pilot-005` | Reserved | TBD (expansion) |

**Do not create real organizations or users until explicit Platform Owner authorization.**