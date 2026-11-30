# W7-01 Pilot Acceptance Register

## Purpose

Structured register for tracking up to five pilot organizations from identification through final acceptance. Operational statuses only — **not implemented as database enums**.

**Important**: The pilot organizations listed below (PILOT-001 through PILOT-005) represent **planned pilot slots**, not active or onboarded organizations. No real pilot organizations have been onboarded. All statuses are ☐ Pending. This register documents the intended structure and process for when actual pilot organizations are identified and approved.

---

## Operational Status Definitions

| Status | Code | Description | Terminal? |
|--------|------|-------------|-----------|
| Identified | `identified` | Candidate organization identified, not yet approved | No |
| Pending Approval | `pending_approval` | Submitted for Platform Owner approval | No |
| Approved | `approved` | Platform Owner approved for onboarding | No |
| Onboarding | `onboarding` | Invitation sent, administrator activating | No |
| Ready for Campaign | `ready_for_campaign` | Admin trained, wallet funded, consent verified | No |
| Active | `active` | At least one campaign executing or completed | No |
| Under Review | `under_review` | Campaign(s) done, reconciliation/feedback pending | No |
| Completed | `completed` | All acceptance criteria met, Owner approved | **Yes** |
| Suspended | `suspended` | Platform-initiated pause (safety/compliance) | No |
| Withdrawn | `withdrawn` | Organization-initiated withdrawal | **Yes** |

---

## Pilot Register

### PILOT-001

| Field | Value |
|-------|-------|
| **Pilot Identifier** | PILOT-001 |
| **Organization Reference** | (Legal name) |
| **Organization Slug** | `pilot-001` |
| **Use Case** | Appointment reminders |
| **Max Recipients/Campaign** | 100 |
| **Max Concurrent Campaigns** | 2 |
| **Approved Campaign Budget** | UGX 50,000 initial |

#### Participation & Approval

| Milestone | Status | Date | Approver | Evidence |
|-----------|--------|------|----------|----------|
| Participation Approval | ☐ Pending | | | |
| Platform Owner Approval | ☐ Pending | | | |
| Legal/Compliance Review | ☐ Pending | | | |

#### Onboarding

| Milestone | Status | Date | Evidence |
|-----------|--------|------|----------|
| Organization Created | ☐ | | `Organization.id` |
| Admin Invitation Sent | ☐ | | `Invitation.id` |
| Admin Activated | ☐ | | `Membership.createdAt` |
| Additional Users Invited | ☐ | | Count |
| Training Completed | ☐ | | Attendance record |
| Consent Process Verified | ☐ | | Consent checklist |
| Wallet Funded | ☐ | | `WalletEntry` reference |

#### Campaign Execution

| Campaign | Status | Launch Date | Completion Date | Recipients | Cost (UGX) | Reconciliation | Evidence |
|----------|--------|-------------|-----------------|------------|------------|----------------|----------|
| Campaign 1 | ☐ Planned | | | | | ☐ | |
| Campaign 2 | ☐ Planned | | | | | ☐ | |
| Campaign 3 | ☐ Planned | | | | | ☐ | |

#### Callback & Financial Reconciliation

| Campaign | Callback Reconciled | Wallet Reconciled | Provider Cost Verified | Analytics Verified | Support Incidents |
|----------|---------------------|-------------------|------------------------|--------------------|-------------------|
| Campaign 1 | ☐ | ☐ | ☐ | ☐ | |
| Campaign 2 | ☐ | ☐ | ☐ | ☐ | |
| Campaign 3 | ☐ | ☐ | ☐ | ☐ | |

#### Monitoring & Support

| Area | Status | Evidence |
|------|--------|----------|
| Baseline Metrics Recorded | ☐ | Monitoring checklist |
| Thresholds Approved | ☐ | Owner approval |
| Campaign Monitoring Active | ☐ | Dashboard screenshots |
| Support Log Entries | ☐ | Support log reference |
| Escalation Tested | ☐ | Test record |

#### Feedback & Acceptance

| Item | Status | Date | Evidence |
|------|--------|------|----------|
| Pilot Feedback Collected | ☐ | | Survey/interview notes |
| Final Reconciliation Complete | ☐ | | All campaigns ☐ |
| Outstanding Actions | ☐ | | List |
| **Final Acceptance** | ☐ **Pending** | | **Owner signature** |

---

### PILOT-002

| Field | Value |
|-------|-------|
| **Pilot Identifier** | PILOT-002 |
| **Organization Reference** | (Legal name) |
| **Organization Slug** | `pilot-002` |
| **Use Case** | Payment notifications |
| **Max Recipients/Campaign** | 200 |
| **Max Concurrent Campaigns** | 3 |
| **Approved Campaign Budget** | UGX 50,000 initial |

#### Participation & Approval

| Milestone | Status | Date | Approver | Evidence |
|-----------|--------|------|----------|----------|
| Participation Approval | ☐ Pending | | | |
| Platform Owner Approval | ☐ Pending | | | |
| Legal/Compliance Review | ☐ Pending | | | |

#### Onboarding

| Milestone | Status | Date | Evidence |
|-----------|--------|------|----------|
| Organization Created | ☐ | | `Organization.id` |
| Admin Invitation Sent | ☐ | | `Invitation.id` |
| Admin Activated | ☐ | | `Membership.createdAt` |
| Additional Users Invited | ☐ | | Count |
| Training Completed | ☐ | | Attendance record |
| Consent Process Verified | ☐ | | Consent checklist |
| Wallet Funded | ☐ | | `WalletEntry` reference |

#### Campaign Execution

| Campaign | Status | Launch Date | Completion Date | Recipients | Cost (UGX) | Reconciliation | Evidence |
|----------|--------|-------------|-----------------|------------|------------|----------------|----------|
| Campaign 1 | ☐ Planned | | | | | ☐ | |
| Campaign 2 | ☐ Planned | | | | | ☐ | |
| Campaign 3 | ☐ Planned | | | | | ☐ | |

#### Callback & Financial Reconciliation

| Campaign | Callback Reconciled | Wallet Reconciled | Provider Cost Verified | Analytics Verified | Support Incidents |
|----------|---------------------|-------------------|------------------------|--------------------|-------------------|
| Campaign 1 | ☐ | ☐ | ☐ | ☐ | |
| Campaign 2 | ☐ | ☐ | ☐ | ☐ | |
| Campaign 3 | ☐ | ☐ | ☐ | ☐ | |

#### Monitoring & Support

| Area | Status | Evidence |
|------|--------|----------|
| Baseline Metrics Recorded | ☐ | Monitoring checklist |
| Thresholds Approved | ☐ | Owner approval |
| Campaign Monitoring Active | ☐ | Dashboard screenshots |
| Support Log Entries | ☐ | Support log reference |
| Escalation Tested | ☐ | Test record |

#### Feedback & Acceptance

| Item | Status | Date | Evidence |
|------|--------|------|----------|
| Pilot Feedback Collected | ☐ | | Survey/interview notes |
| Final Reconciliation Complete | ☐ | | All campaigns ☐ |
| Outstanding Actions | ☐ | | List |
| **Final Acceptance** | ☐ **Pending** | | **Owner signature** |

---

### PILOT-003

| Field | Value |
|-------|-------|
| **Pilot Identifier** | PILOT-003 |
| **Organization Reference** | (Legal name) |
| **Organization Slug** | `pilot-003` |
| **Use Case** | Service alerts |
| **Max Recipients/Campaign** | 500 |
| **Max Concurrent Campaigns** | 1 |
| **Approved Campaign Budget** | UGX 50,000 initial |

#### Participation & Approval

| Milestone | Status | Date | Approver | Evidence |
|-----------|--------|------|----------|----------|
| Participation Approval | ☐ Pending | | | |
| Platform Owner Approval | ☐ Pending | | | |
| Legal/Compliance Review | ☐ Pending | | | |

#### Onboarding

| Milestone | Status | Date | Evidence |
|-----------|--------|------|----------|
| Organization Created | ☐ | | `Organization.id` |
| Admin Invitation Sent | ☐ | | `Invitation.id` |
| Admin Activated | ☐ | | `Membership.createdAt` |
| Additional Users Invited | ☐ | | Count |
| Training Completed | ☐ | | Attendance record |
| Consent Process Verified | ☐ | | Consent checklist |
| Wallet Funded | ☐ | | `WalletEntry` reference |

#### Campaign Execution

| Campaign | Status | Launch Date | Completion Date | Recipients | Cost (UGX) | Reconciliation | Evidence |
|----------|--------|-------------|-----------------|------------|------------|----------------|----------|
| Campaign 1 | ☐ Planned | | | | | ☐ | |
| Campaign 2 | ☐ Planned | | | | | ☐ | |
| Campaign 3 | ☐ Planned | | | | | ☐ | |

#### Callback & Financial Reconciliation

| Campaign | Callback Reconciled | Wallet Reconciled | Provider Cost Verified | Analytics Verified | Support Incidents |
|----------|---------------------|-------------------|------------------------|--------------------|-------------------|
| Campaign 1 | ☐ | ☐ | ☐ | ☐ | |
| Campaign 2 | ☐ | ☐ | ☐ | ☐ | |
| Campaign 3 | ☐ | ☐ | ☐ | ☐ | |

#### Monitoring & Support

| Area | Status | Evidence |
|------|--------|----------|
| Baseline Metrics Recorded | ☐ | Monitoring checklist |
| Thresholds Approved | ☐ | Owner approval |
| Campaign Monitoring Active | ☐ | Dashboard screenshots |
| Support Log Entries | ☐ | Support log reference |
| Escalation Tested | ☐ | Test record |

#### Feedback & Acceptance

| Item | Status | Date | Evidence |
|------|--------|------|----------|
| Pilot Feedback Collected | ☐ | | Survey/interview notes |
| Final Reconciliation Complete | ☐ | | All campaigns ☐ |
| Outstanding Actions | ☐ | | List |
| **Final Acceptance** | ☐ **Pending** | | **Owner signature** |

---

### PILOT-004 (Reserved for Expansion)

| Field | Value |
|-------|-------|
| **Pilot Identifier** | PILOT-004 |
| **Organization Reference** | TBD |
| **Organization Slug** | `pilot-004` |
| **Use Case** | TBD (requires separate approval) |
| **Max Recipients/Campaign** | TBD |
| **Max Concurrent Campaigns** | TBD |
| **Approved Campaign Budget** | TBD |

**Status**: `identified` — awaiting expansion approval

---

### PILOT-005 (Reserved for Expansion)

| Field | Value |
|-------|-------|
| **Pilot Identifier** | PILOT-005 |
| **Organization Reference** | TBD |
| **Organization Slug** | `pilot-005` |
| **Use Case** | TBD (requires separate approval) |
| **Max Recipients/Campaign** | TBD |
| **Max Concurrent Campaigns** | TBD |
| **Approved Campaign Budget** | TBD |

**Status**: `identified` — awaiting expansion approval

---

## Register Maintenance Rules

1. **Single Source of Truth** — This register is the authoritative pilot tracking document
2. **Update in Real Time** — Update status at each milestone completion
3. **Evidence References** — Every status change must include evidence reference
4. **No Deletion** — Status changes are append-only; use new rows for corrections
5. **Owner Approval Required** — Final Acceptance requires Platform Owner signature
6. **Archival** — Completed/Withdrawn pilots archived but retained for audit

---

## Cross-Reference Index

| Pilot | Acceptance Register | Consent Checklist | Support Log | Monitoring Checklist | Campaign Checklists |
|-------|---------------------|-------------------|-------------|---------------------|---------------------|
| PILOT-001 | This document | `pilot-consent-checklist.md` | External support log | `pilot-monitoring-checklist.md` | Per-campaign |
| PILOT-002 | This document | `pilot-consent-checklist.md` | External support log | `pilot-monitoring-checklist.md` | Per-campaign |
| PILOT-003 | This document | `pilot-consent-checklist.md` | External support log | `pilot-monitoring-checklist.md` | Per-campaign |

---

## Status Transition Log (Append-Only)

| Date (UTC) | Pilot | From Status | To Status | Trigger | Authorized By | Evidence |
|------------|-------|-------------|-----------|---------|---------------|----------|
| | | | | | | |

*Add rows as status transitions occur. Do not modify existing rows.*