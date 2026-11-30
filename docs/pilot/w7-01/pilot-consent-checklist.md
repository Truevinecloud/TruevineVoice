# W7-01 Pilot Consent Checklist

## Purpose

Verify and document consent at two distinct levels:
1. **Organization Participation Consent** — pilot organization's agreement to participate
2. **Recipient Contact Consent** — lawful authorization to contact campaign recipients

These are separate consent domains with different legal bases and evidence requirements.

---

## Part A: Organization Participation Consent

### A.1 Pilot Participation Approval

| Item | Requirement | Evidence | Status |
|------|-------------|----------|--------|
| A.1.1 | Organization legal entity verified | Certificate of incorporation / registration | ☐ |
| A.1.2 | Authorized representative identified | Signed authorization letter on letterhead | ☐ |
| A.1.3 | Representative authority confirmed | Board resolution / power of attorney | ☐ |
| A.1.4 | Pilot terms reviewed and accepted | Signed pilot participation agreement | ☐ |
| A.1.5 | Data processing agreement executed | DPA signed by both parties | ☐ |
| A.1.6 | Platform Owner approval recorded | Written approval in Acceptance Register | ☐ |

### A.2 Approved Campaign Purpose

| Item | Requirement | Evidence | Status |
|------|-------------|----------|--------|
| A.2.1 | Campaign purpose documented | Use case description with business justification | ☐ |
| A.2.2 | Purpose aligns with pilot scope | Matches approved use cases (appointment reminders, payment notifications, service alerts) | ☐ |
| A.2.3 | Purpose communicated to recipients | Script/template shows purpose disclosure | ☐ |
| A.2.4 | Platform Owner approves purpose | Approval recorded per campaign | ☐ |

### A.3 Organization-Level Data Protection

| Item | Requirement | Evidence | Status |
|------|-------------|----------|--------|
| A.3.1 | Data controller/processor roles defined | DPA specifies roles | ☐ |
| A.3.2 | Data processing purpose limited | Purpose limitation in DPA | ☐ |
| A.3.3 | Retention periods agreed | Retention schedule in DPA | ☐ |
| A.3.4 | Security measures documented | Technical/organizational measures | ☐ |
| A.3.5 | Breach notification procedure | 72-hour notification process | ☐ |
| A.3.6 | International transfer safeguards | None (data stays in Uganda) | ☐ |

### A.4 Pilot Withdrawal Consent

| Item | Requirement | Evidence | Status |
|------|-------------|----------|--------|
| A.4.1 | Withdrawal procedure documented | Runbook §9.2 | ☐ |
| A.4.2 | Data disposal on withdrawal agreed | Retention/disposal schedule | ☐ |
| A.4.3 | Financial settlement on withdrawal | Wallet balance zero or refunded | ☐ |

---

## Part B: Recipient Contact Consent

### B.1 Consent Basis Verification

| Consent Basis | Uganda Legal Basis | Evidence Required |
|---------------|-------------------|-------------------|
| Explicit consent | Data Protection and Privacy Act 2019, §6(a) | Signed consent form, timestamped digital record |
| Contract performance | DPA 2019, §6(b) | Contract clause authorizing contact |
| Legitimate interest | DPA 2019, §6(f) | Legitimate Interest Assessment (LIA) |
| Legal obligation | DPA 2019, §6(c) | Statutory reference |
| Vital interests | DPA 2019, §6(d) | Emergency documentation |

**Pilot Requirement**: Explicit consent or contract performance only. Legitimate interest requires separate legal review.

### B.2 Consent Evidence per Recipient

| Field | Required | Source | Storage |
|-------|----------|--------|---------|
| Recipient identifier | ✅ | Contact record (`phoneE164`) | `Contact` table |
| Consent timestamp | ✅ | `voiceConsentAt` | `Contact` table |
| Consent source | ✅ | `voiceConsentSource` (e.g., "web_form", "paper", "verbal_recorded") | `Contact` table |
| Consent purpose | ✅ | `voiceConsentPurpose` (e.g., "appointment_reminders") | `Contact` table |
| Evidence reference | ✅ | `voiceConsentEvidenceReference` (document ID, recording ID) | `Contact` table |
| Verified by | ✅ | `voiceConsentVerifiedById` (membership user ID) | `Contact` table |
| Suppression status | ✅ | `suppressedAt`, `suppressionReason` | `Contact` table |

### B.3 Consent Collection Process

**For each recipient batch**:

| Step | Action | Verification |
|------|--------|--------------|
| 1 | Identify lawful basis per recipient | Legal review per batch |
| 2 | Collect consent evidence | Upload to evidence store, record reference |
| 3 | Enter consent in platform | `POST /contacts` with consent fields |
| 4 | Verify consent in platform | `voiceConsentAt` not null, purpose matches campaign |
| 5 | Run preflight | `eligibleContactCount` > 0 |
| 6 | Document in campaign record | Campaign links to contact groups |

### B.4 Consent Validation Rules (Enforced by Platform)

| Rule | Enforcement Point | Error Code |
|------|-------------------|------------|
| No voice consent → not eligible | `ContactsService.countEligibleForCampaign` | Excluded from count |
| Suppressed → not eligible | Same | Excluded from count |
| Consent purpose mismatch | Campaign preflight | `no_eligible_contacts` |
| Duplicate phone (E.164) | DB unique constraint | `contact_phone_change_restricted` |
| Phone change with consent/suppression | `ContactsService` update | `contact_phone_change_restricted` |

---

## Part C: Opt-Out & Suppression Procedures

### C.1 Recipient Opt-Out

| Channel | Process | Platform Action |
|---------|---------|-----------------|
| Voice call (DTMF) | Press 9 during call | Callback sets `suppressedAt` |
| SMS reply | Reply STOP | Webhook sets `suppressedAt` |
| Email | Click unsubscribe | Support sets `suppressedAt` |
| Verbal request | Call support | Support sets `suppressedAt` |

**Platform guarantees**:
- Suppression is immediate (DB write)
- Suppressed contacts excluded from all future campaigns
- Suppression reason recorded
- Opt-out honored within same campaign if possible (idempotency)

### C.2 Suppression Management

| Action | Permission | Audit |
|--------|------------|-------|
| View suppressed contacts | `contact:read` | Audit read |
| Suppress contact | `contact:update` | `contact.updated` with `suppressedAt` |
| Unsuppress contact | `contact:update` (OWNER/ADMIN only) | `contact.updated` with `suppressedAt: null` |
| Bulk suppression | `contact:import` | Import audit trail |

---

## Part D: Personal Information Protection

### D.1 Data Minimization

| Data Collected | Purpose | Retention |
|----------------|---------|-----------|
| Phone (E.164) | Call delivery | Campaign + 1 year |
| Name | Personalization | Campaign + 1 year |
| Email | Alternative contact | Campaign + 1 year |
| Consent metadata | Compliance proof | 7 years (audit) |
| Call events | Delivery proof | Campaign + 1 year |

**Not collected**: National ID, date of birth, location, health data, financial data.

### D.2 Access Controls

| Role | Contact Data Access |
|------|---------------------|
| OWNER | Full (create, read, update, import) |
| ADMIN | Full |
| CAMPAIGN_MANAGER | Read, create, update, import |
| BILLING | None |
| VIEWER | Read only |
| Platform SUPPORT_ADMIN | Read-only diagnostics (RBAC-014) |

### D.3 Encryption

| State | Protection |
|-------|------------|
| At rest (DB) | PostgreSQL TDE / volume encryption |
| In transit | TLS 1.3 (all API) |
| In backups | age encryption (backup.sh) |
| In logs | Redacted (no phone in logs) |

---

## Part E: Complaint Management

### E.1 Complaint Channels

| Channel | Handler | SLA |
|---------|---------|-----|
| In-call DTMF | Automated | Immediate suppression |
| Support email | Support team | 4 hours acknowledgment |
| Platform admin | OPERATIONS_ADMIN | 1 hour acknowledgment |
| Regulatory | Platform Owner | 24 hours acknowledgment |

### E.2 Complaint Handling Process

1. **Receive** — Log in Pilot Support Log with category "complaint"
2. **Acknowledge** — Within SLA, confirm receipt to complainant
3. **Investigate** — Check consent evidence, suppression status, campaign records
4. **Resolve** — Suppress contact, refund if charged, correct process
5. **Record** — Resolution in Support Log, update consent/suppression if needed
6. **Report** — Summary to Platform Owner weekly

### E.3 Escalation

| Level | Trigger | Action |
|-------|---------|--------|
| 1 | Single complaint | Support resolves |
| 2 | 3+ complaints same campaign | OPERATIONS_ADMIN reviews campaign |
| 3 | Regulatory inquiry | Platform Owner + Legal |
| 4 | Media/public escalation | Platform Owner + Crisis plan |

---

## Part F: Pilot Withdrawal & Data Deletion

### F.1 Withdrawal Triggers

- Organization requests withdrawal
- Platform suspends for safety/compliance
- Pilot completes (all campaigns done)

### F.2 Deletion Procedure

| Data | Action | Timeline |
|------|--------|----------|
| Contact PII | Anonymize (hash phone, remove name/email) | 30 days post-withdrawal |
| Consent evidence | Retain (compliance proof) | 7 years |
| Campaign records | Anonymize (remove contact links) | 30 days |
| Wallet ledger | Retain (financial record) | 7 years |
| Audit events | Retain (immutable) | 7 years |
| Audio assets | Delete | 30 days |
| Support logs | Anonymize | 3 years |

**Note**: Full deletion not possible due to append-only audit/ledger. Anonymization is the withdrawal mechanism.

---

## Part G: Approval & Review Records

### G.1 Consent Review Checkpoints

| Checkpoint | Timing | Reviewer | Evidence |
|------------|--------|----------|----------|
| Pre-onboarding | Before invitation | Legal | Consent basis memo |
| Pre-campaign | Before launch | Platform Owner | Preflight + consent sample |
| Mid-pilot | Monthly | DPO (if appointed) | Consent audit sample |
| Post-campaign | After each campaign | Operations | Reconciliation report |
| Withdrawal | At withdrawal | Legal | Deletion confirmation |

### G.2 Record Keeping

All consent records stored in:
- **Platform**: `Contact` table (consent fields), `SecurityAuditEvent` (consent changes)
- **Evidence store**: Referenced by `voiceConsentEvidenceReference`
- **Pilot Acceptance Register**: Summary per organization

---

## Disclaimer

This checklist documents **platform-enforced controls and operational procedures**. It does not constitute legal advice or a compliance guarantee. The pilot organization and Truevine Voice must each obtain independent legal review of their obligations under the Uganda Data Protection and Privacy Act 2019 and the Uganda Communications Act 2013.

**Do not claim legal compliance without appropriate legal review.**