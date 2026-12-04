# Customer and Platform Admin Manual Testing Guide

This guide covers read-only and write verification surfaces available in the deployed
application. It does not authorize any billable call, live provider activation, or
production financial change. Every action marked "owner approval required" needs the
Project Owner's separate explicit authorization before execution.

## 1. Customer application

URL: `https://voice.truevinecloud.online`

### 1.1 Sign-in and session

| Step | Action | Expected result | Owner approval |
|------|--------|-----------------|----------------|
| 1 | Open the customer application | Login page loads | No |
| 2 | Sign in with an authorized organization member account | Session established, redirected to dashboard | No |
| 3 | Open `/auth/me` (or the account profile) | Returns the signed-in user's organization membership | No |
| 4 | Sign out | Session cleared, redirected to sign-in | No |

### 1.2 Campaign draft preparation

| Step | Action | Expected result | Owner approval |
|------|--------|-----------------|----------------|
| 1 | Open Campaigns in the authorized organization workspace | Campaign list loads, shows existing drafts | No |
| 2 | Create a draft campaign (name, audio asset, contact groups, schedule, retry bounds) | Draft saved in `DRAFT` status | No |
| 3 | Open the draft for editing | Draft fields are editable; status cannot be changed during preparation | No |
| 4 | Run campaign preflight | Returns `valid` boolean, eligible contact count, audio availability, schedule validity, retry configuration, and `activation: { status: 'unavailable' }` | No |
| 5 | Review preflight issues | Issues returned as `campaign_not_draft`, `audio_required`, `audio_unavailable`, `audience_required`, `no_eligible_contacts`, `schedule_required`, `schedule_too_soon`, `schedule_too_far`, `retry_configuration_invalid` | No |
| 6 | Review campaign status report | Returns total, draft, active, completed counts for the organization | No |

**No activate or schedule route exists in the current release.** Campaign activation endpoints (`POST /organizations/:organizationId/campaigns/:campaignId/activate` and `/schedule`) are intentionally unavailable. Customer-side activation cannot be tested until those routes are implemented, approved, and deployed.

### 1.3 Audio Library

| Step | Action | Expected result | Owner approval |
|------|--------|-----------------|----------------|
| 1 | Open Audio Library | Existing approved recording appears | No |
| 2 | Play, pause, resume, seek, replay the existing recording | Playback works without media or library-loading errors | No |
| 3 | Refresh and play again | Playback persists across reloads | No |
| 4 | (Owner-approved fixture only) Record or upload a new audio asset | New asset appears once in the library | Owner approval for new fixture |
| 5 | Open a playback-only audio route in an isolated session without organization access | Access denied (HTTP 401/403) | No |

### 1.4 Billing and wallet (read-only)

| Step | Action | Expected result | Owner approval |
|------|--------|-----------------|----------------|
| 1 | Open Billing in the organization workspace | Wallet balance shown in UGX minor units | No |
| 2 | Review wallet transactions | Append-only ledger entries listed | No |
| 3 | Attempt a top-up | Top-up form is available; submission creates a pending top-up | No (top-up is a financial action requiring owner-approved amount) |

**No top-up execution, wallet reservation, or settlement for campaign calls can be tested without approved tariffs and owner authorization.**

### 1.5 Reports

| Step | Action | Expected result | Owner approval |
|------|--------|-----------------|----------------|
| 1 | Open Reports | Campaign status report returns 200 | No |
| 2 | Request CSV export | Export returns 200 with campaign data | No |

## 2. Platform Admin application

URL: `https://admin.voice.truevinecloud.online/admin`

### 2.1 Voice provider configuration (Africa's Talking)

| Step | Action | Expected result | Owner approval |
|------|--------|-----------------|----------------|
| 1 | Sign in with a Platform Owner session | Admin portal loads | No |
| 2 | Open Voice Providers settings | Sandbox and Production environments listed | No |
| 3 | View readiness for each environment | Readiness reasons shown (`NOT_CONFIGURED`, `DISABLED`, `PRODUCTION_GATE_DISABLED`, `EMERGENCY_STOP`, `NOT_VERIFIED`, etc.) | No |
| 4 | Save Sandbox credentials | Configuration saved; environment disabled; verification cleared | Owner approval for Sandbox credentials |
| 5 | Test Connection (Sandbox) | Credentials checked against provider; result recorded (`verified`/`rejected`/`unavailable`) | Owner approval for Sandbox connection test |
| 6 | Activate Sandbox | Requires `PLATFORM_OWNER_ACTIVATION` authorization; no billable call made | Owner approval |
| 7 | View Production configuration | Both environments shown; Production disabled with no key or voice number | No |
| 8 | View change history | Audited configuration changes listed without secret values | No |

**Production voice provider activation, credential changes, and any live provider call require separate explicit owner approval.**

### 2.2 Platform operations

| Step | Action | Expected result | Owner approval |
|------|--------|-----------------|----------------|
| 1 | Open Platform Operations | Health, metrics, campaigns, organizations listed | No (read-only) |
| 2 | View campaign list (platform-scoped) | All organization campaigns visible | No (read-only) |
| 3 | Emergency-stop a campaign | Requires `platform:operations:write` + CSRF; audited | Owner approval |
| 4 | View pilot metrics report | Platform-level metrics returned | No (read-only) |

### 2.3 Audit and support

| Step | Action | Expected result | Owner approval |
|------|--------|-----------------|----------------|
| 1 | Open Audit trail | Read-only audit events for authorized roles | No |
| 2 | Open Support diagnostics | Organization and user diagnostics for approved support roles | No |

## 3. What cannot be tested without owner approval

The following are blocked until the Project Owner explicitly approves each item:

- Approved production tariffs and currency policy (pricing preflight returns `unavailable` until rated input exists)
- Customer campaign activation and scheduling routes (not implemented in the current release)
- Wallet reservation and settlement integration with campaign activation
- Production Africa's Talking provider configuration and activation
- Live billable calls of any kind
- First controlled live campaign test

## 4. Readiness gates before any live call

All of the following must be confirmed before the first controlled live campaign test:

- [ ] W7-03 release-blocking security checks passed
- [ ] Required live security acceptance completed
- [ ] Africa's Talking provider configuration verified (Production)
- [ ] Callback readiness verified
- [ ] Approved production tariffs available
- [ ] Wallet controls operational
- [ ] Campaign activation endpoint implemented and deployed
- [ ] Emergency-stop controls operational
- [ ] Recipient consent confirmed
- [ ] Exact test telephone number confirmed
- [ ] Maximum financial exposure confirmed (spending cap)
- [ ] Stop conditions and cleanup plan documented
- [ ] Project Owner separately authorizes the exact test (one recipient, one recording, one call attempt, approved tariff, explicit spending cap)

No call is initiated until every gate above is satisfied and the owner provides separate written authorization for the exact test parameters.
