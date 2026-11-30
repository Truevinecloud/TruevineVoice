# W7-01 Pilot Training Guide

## For Pilot Organization Administrators

**Version**: 1.0 (Documentation-only — verify against actual UI before delivery)
**Audience**: Designated Organization Administrators (OWNER role)
**Duration**: ~2.5 hours total (can be split across sessions)

### Functionality Status Legend

Throughout this guide, features are tagged with status indicators:

| Tag | Meaning |
|-----|---------|
| ✅ **Implemented** | Code exists in repository at base commit `15928c6` (main) |
| 🔍 **Verified in Dev** | Tested in development/disposable environment |
| ⚙️ **Requires Prod Config** | Needs production configuration (email, provider credentials, etc.) |
| ⏳ **Pending Op Acceptance** | Awaits formal operational acceptance per AGENTS.md §15 |

Features without tags are implemented but not yet verified in production.

---

## Prerequisites

- Invitation email received from Truevine Voice Platform
- Corporate email access
- Understanding of organization's campaign use cases
- List of recipient contacts with consent evidence

---

## Module 1: Account Activation & Secure Login (15 min)

### 1.1 Accept Invitation

1. Open invitation email from `noreply@truevinevoice.example.com`
2. Click **Accept Invitation** link (expires in 7 days)
3. If you have an existing Truevine Voice account:
   - Sign in with your credentials
   - Confirm organization access
4. If new to Truevine Voice:
   - Click **Create Account**
   - Set password (minimum 12 characters)
   - Complete activation

### 1.2 Secure Login

1. Navigate to `https://voice.truevinecloud.online` (customer portal)
2. Enter email and password
3. **Security notes**:
   - Sessions expire after 24 hours of inactivity
   - Password reset via "Forgot password" link
   - No MFA currently — use strong unique password
   - Always sign out on shared devices

### 1.3 Verify Access

After login, confirm you see:
- Organization name in header
- **Dashboard** with campaign summary
- **Navigation**: Campaigns, Contacts, Audio, Billing, Reports, Team

**Troubleshooting**: If you see "Access denied" or wrong organization, contact support immediately.

---

## Module 2: User Management & Roles (20 min)

### 2.1 Understanding Roles

| Role | Can Do | Cannot Do | Typical User |
|------|--------|-----------|--------------|
| **OWNER** (you) | Everything + transfer ownership | — | Designated admin |
| **ADMIN** | Manage users, campaigns, audio, contacts, reports | Billing, ownership transfer | Operations lead |
| **CAMPAIGN_MANAGER** | Campaigns, audio, contacts, reports | User mgmt, billing, ownership | Campaign operators |
| **BILLING** | Wallet, billing, top-up requests | Campaigns, contacts, audio | Finance |
| **VIEWER** | Read-only: campaigns, audio, reports | Any writes | Stakeholders |

### 2.2 Invite Team Members

1. Go to **Team** → **Invite Member**
2. Enter:
   - **Email**: Corporate email only
   - **Role**: Select appropriate role (see table above)
   - **Reason**: Business justification (audited)
3. Click **Send Invitation**
4. Invitee receives email with 7-day activation link

### 2.3 Manage Existing Members

**Team** page shows:
- Name, email, role, joined date
- **Actions** (per your permissions):
  - **Change Role** — within delegation rules (OWNER → ADMIN/CAMPAIGN_MANAGER/VIEWER; ADMIN → CAMPAIGN_MANAGER/VIEWER)
  - **Remove Member** — cannot remove yourself or last OWNER
  - **Revoke Invitation** — for pending invitations

### 2.4 Delegation Rules (Enforced by Platform)

- You cannot grant a role you don't have
- You cannot grant a role with equal/higher permissions
- OWNER role only via **Ownership Transfer** (separate audited action)
- BILLING role requires OWNER explicit grant

---

## Module 3: Contact Management & Consent (30 min)

### 3.1 Contact Basics

**Contacts** page (`/app/contacts`):
- List, search, add, edit, delete contacts
- Phone numbers **auto-normalized** to E.164 (e.g., `+256700123456`)
- Phone cannot be edited once set (create new contact instead)
- Name and email editable

### 3.2 Consent Requirements (MANDATORY)

**Every contact MUST have voice consent before campaign inclusion.**

| Consent Field | Required | Description | Example |
|---------------|----------|-------------|---------|
| **Consent Date** | ✅ | When consent obtained | `2026-11-15T10:30:00Z` |
| **Consent Source** | ✅ | How consent obtained | `web_form`, `paper_signed`, `verbal_recorded` |
| **Consent Purpose** | ✅ | Specific campaign purpose | `appointment_reminders`, `payment_notifications` |
| **Evidence Reference** | ✅ | Link to consent proof | `doc-consent-2026-001`, `recording-call-456` |
| **Verified By** | ✅ | Team member who verified | Auto-set to your user ID |

### 3.3 Adding Contacts with Consent

1. **Contacts** → **Add Contact**
2. Fill required fields:
   - Phone (E.164)
   - Name
   - Email (optional)
3. **Consent section** (all required):
   - Consent Date (date picker)
   - Consent Source (dropdown)
   - Consent Purpose (dropdown — must match approved use case)
   - Evidence Reference (free text — document ID)
4. **Save** — contact created with consent

### 3.4 Contact Groups

1. **Contact Groups** → **Create Group**
2. Name group (e.g., "Clinic Patients - Kampala")
3. Add existing contacts to group
4. Groups used for campaign audience selection

### 3.5 Suppression & Opt-Out

- **Suppress contact**: Contact → **Suppress** → select reason
- **Opt-out channels** (automatic):
  - Press `9` during voice call
  - Reply `STOP` to SMS
  - Click unsubscribe in email
- Suppressed contacts **excluded from all campaigns**
- View suppressed contacts: filter by "Suppressed" status

### 3.6 CSV Import (Bulk)

1. **Contacts** → **Import**
2. Download template (CSV with headers)
3. Include consent columns:
   - `voice_consent_at` (ISO 8601)
   - `voice_consent_source`
   - `voice_consent_purpose`
   - `voice_consent_evidence_reference`
4. Upload → review results → confirm

**Important**: Import validates consent fields. Rows without valid consent are rejected.

---

## Module 4: Audio Preparation (20 min)

### 4.1 Audio Library

**Audio** page (`/app/audio`):
- List organization audio assets
- Upload recordings
- Generate TTS (Text-to-Speech)
- View usage quotas

### 4.2 Recording Upload

1. **Audio** → **Upload Recording**
2. Select file (WAV/MP3, max 10 MB)
3. Enter name (e.g., "Appointment Reminder - English")
3. **Upload** → processed and stored
4. Asset appears in library with ID

### 4.3 Text-to-Speech (TTS)

1. **Audio** → **Generate TTS**
2. Enter message text (max 3000 chars)
3. Select voice (AWS Polly voices available)
4. **Generate** → creates audio asset
5. Review playback before campaign use

### 4.4 Audio Quotas (Per Organization)

| Limit | Default | Adjustment |
|-------|---------|------------|
| Max total storage | 50 MB | Platform Owner request |
| Max single file | 10 MB | Platform Owner request |
| Max files | 100 | Platform Owner request |

**Monitor**: Audio page shows current usage vs quotas.

---

## Module 5: Campaign Creation (30 min)

### 5.1 Campaign Builder

**Campaigns** → **Create Campaign** (`/app/campaigns`):

**Required Fields**:
| Field | Description | Validation |
|-------|-------------|------------|
| **Name** | Descriptive name | 1-200 chars |
| **Audio Asset** | Select from library | Must exist |
| **Schedule** | Future date/time | ≥ 5 min, ≤ 365 days |
| **Retry Attempts** | Total tries (1-5) | Default: 3 |
| **Retry Delay** | Minutes between retries | 5-1440 min, default: 60 |
| **Audience Groups** | Select 1-20 contact groups | Must have eligible contacts |

### 5.2 Campaign States

| State | Description | Editable? |
|-------|-------------|-----------|
| **DRAFT** | Preparation only | ✅ Yes |
| **ACTIVE** | Executing/dispatched | ❌ No (emergency stop only) |
| **COMPLETED** | Finished | ❌ No |
| **PAUSED** | Emergency stopped | ❌ No (platform only) |

### 5.3 Preflight Validation (MANDATORY)

Before launch, **always run Preflight**:

1. Open campaign → **Run Preflight**
2. Check results:
   - ✅ **Valid**: All checks pass
   - ❌ **Issues**: Fix before launch
3. Common issues:
   - `audio_required` — select audio asset
   - `audience_required` — select 1-20 contact groups
   - `no_eligible_contacts` — check consent/suppression
   - `schedule_too_soon` — schedule ≥ 5 min future
   - `retry_configuration_invalid` — fix retry settings

**Preflight shows**: Eligible contact count, estimated cost, issues list.

### 5.4 Campaign Launch

**Only after preflight = valid**:

1. Campaign in DRAFT → **Launch Campaign**
2. Confirm launch (requires `campaign:launch` permission)
3. Campaign status → **ACTIVE**
4. Dispatch begins at scheduled time

**Note**: Launch is irreversible. Emergency stop only via Platform Operations.

---

## Module 6: Wallet Management (15 min)

### 6.1 Wallet Overview

**Billing** page (`/app/billing`):
- **Current Balance**: Derived from ledger (UGX)
- **Transaction History**: All ledger entries
- **Top-up Requests**: Pending/approved

### 6.2 Top-Up Request

1. **Billing** → **Request Top-Up**
2. Enter amount (UGX, e.g., `500000` = UGX 5,000)
3. **Submit** → creates `TopUpRequest` (PENDING)
4. **Payment collection not integrated** — Platform Owner manually credits wallet
5. Check balance after Platform Owner confirms credit

### 6.3 Campaign Cost Estimation

- Preflight shows **estimated cost** based on:
  - Eligible contacts × rate × estimated duration
  - Includes retry attempts
- **Always verify** wallet balance ≥ estimated cost + 20% buffer

### 6.4 Ledger (Append-Only)

- All financial events = `WalletEntry` (immutable)
- Balance = SUM of `amount_minor` (UGX minor units)
- No edits/deletes — corrections via compensating entries
- View full history in Billing page

---

## Module 7: Campaign Approval & Execution (20 min)

### 7.1 Your Responsibility

As Campaign Manager/OWNER:
- ✅ Verify consent for ALL recipients
- ✅ Run preflight and fix ALL issues
- ✅ Confirm wallet has sufficient funds
- ✅ Approve audio content
- ✅ **Launch campaign** (deliberate action)

### 7.2 Platform Controls (Not Your Actions)

| Control | Who | When |
|---------|-----|------|
| Emergency Stop | Platform Operations | Safety/compliance issue |
| Provider Config | Platform Owner | Pre-pilot setup |
| Email Delivery | Platform Owner | Pre-pilot setup |
| Wallet Credit | Platform Owner | After top-up request |

### 7.3 During Campaign

Monitor via **Campaigns** page:
- Status: ACTIVE → COMPLETED
- Progress: Dispatched / Completed / Failed
- **Do not** attempt to modify during execution

### 7.4 Emergency Stop (If Needed)

1. Contact Platform Support immediately
2. Provide: Campaign ID, Organization, Reason
3. Platform Operations executes emergency stop
4. Campaign status → **PAUSED** (irreversible by you)

---

## Module 8: Campaign Reporting (15 min)

### 8.1 Campaign Status Report

**Reports** → **Campaign Status** (`/app/reports`):
- Total campaigns by status
- Per-campaign summary

### 8.2 Campaign Details

Click campaign → see:
- Name, status, schedule
- Audio asset used
- Audience groups
- Retry settings

### 8.3 Delivery Analytics (Future)

Currently available:
- Campaign status summary
- Preflight eligibility counts

Coming:
- Per-recipient delivery status
- Call outcome breakdown
- Cost per campaign
- Retry analysis

---

## Module 9: Support Requests (10 min)

### 9.1 Support Channels

| Channel | For | Response Target |
|---------|-----|-----------------|
| **Email**: `support@truevinevoice.example.com` | General issues | 4 hours |
| **In-App** (future) | Platform issues | 4 hours |
| **Emergency Phone**: `+256-XXX-XXXXXX` | Campaign safety | 15 minutes |

### 9.2 What to Include

Every support request:
1. **Pilot ID** (e.g., PILOT-001)
2. **Organization name**
3. **Issue category** (onboarding, auth, campaigns, audio, billing, consent, performance)
4. **Description** (what, when, impact)
5. **Screenshots/Logs** (if applicable)
6. **Urgency** (low/medium/high/critical)

### 9.3 Support Log

Platform maintains Pilot Support Log with:
- Reference ID
- Status tracking
- Resolution
- Follow-up actions

---

## Module 10: Responsible Platform Usage (20 min)

### 10.1 Compliance Obligations

| Obligation | Your Responsibility |
|------------|---------------------|
| **Recipient Consent** | Maintain valid consent for every contacted number |
| **Purpose Limitation** | Only use approved campaign purposes |
| **Data Minimization** | Collect only required contact fields |
| **Opt-Out Honor** | Immediate suppression on any opt-out |
| **Data Retention** | Follow agreed retention schedules |
| **Breach Reporting** | Report suspected breaches within 24 hours |

### 10.2 Prohibited Activities

- ❌ Contacting numbers without consent
- ❌ Using for purposes not approved
- ❌ Sharing recipient data externally
- ❌ Attempting to bypass suppression
- ❌ Modifying consent records retroactively
- ❌ Exceeding approved recipient/campaign limits
- ❌ Using personal email for business contacts

### 10.3 Audit Trail

All your actions are audited:
- Contact creation/updates (consent changes)
- Campaign creation/launch
- Member invitations/role changes
- Audio uploads
- Top-up requests

**Audit log** available to Platform Support for diagnostics.

### 10.4 Pilot-Specific Rules

| Rule | Detail |
|------|--------|
| **Recipient limit** | Per approved use case (see Acceptance Register) |
| **Campaign limit** | Max concurrent per Acceptance Register |
| **Budget limit** | Per approved budget |
| **Use case** | Only approved purposes |
| **Expansion** | Requires separate Platform Owner approval |

### 10.5 Acknowledgment

By completing this training, you acknowledge:
- [ ] Understanding of consent requirements
- [ ] Understanding of campaign launch process
- [ ] Understanding of wallet/funding process
- [ ] Understanding of support procedures
- [ ] Understanding of compliance obligations
- [ ] Understanding of pilot limits and expansion process
- [ ] Commitment to responsible platform usage

**Signature**: _________________ **Date**: _________________

---

## Quick Reference Card

| Task | Location | Permission |
|------|----------|------------|
| Invite user | Team → Invite | `member:invite` |
| Change role | Team → Actions | `member:update` |
| Add contact | Contacts → Add | `contact:create` |
| Import contacts | Contacts → Import | `contact:import` |
| Create group | Contact Groups → Create | `contact:create` |
| Upload audio | Audio → Upload | `audio:create` |
| Generate TTS | Audio → Generate TTS | `audio:create` |
| Create campaign | Campaigns → Create | `campaign:create` |
| Run preflight | Campaign → Preflight | `campaign:update` |
| Launch campaign | Campaign → Launch | `campaign:launch` |
| Request top-up | Billing → Top-Up | `billing:update` |
| View reports | Reports | `reporting:read` |

---

## Support Contacts

| Role | Contact | Hours |
|------|---------|-------|
| Platform Support | `support@truevinevoice.example.com` | Business hours |
| Emergency (Campaign) | `+256-XXX-XXXXXX` | 24/7 |
| Platform Owner | `owner@truevinevoice.example.com` | Escalation only |

---

**End of Training Guide**

*Verify all UI routes and workflows against actual platform before delivering to pilot administrators. This guide reflects documented implementation as of W7-01 documentation creation.*