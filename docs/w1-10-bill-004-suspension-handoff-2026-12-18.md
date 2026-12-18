# W1-10 and BILL-004 suspension handoff

**Date:** 2026-12-18
**Disposition:** W1-10 **In Progress — Blocked**; BILL-004 **In Progress —
Blocked**

Operational activation and production deployment are intentionally suspended.
This record does not authorize provisioning, credential creation, backup
activation, migration execution, tariff publication, provider calls, payment
operations or wallet mutation.

## W1-10 blockers

The following gates remain open:

1. No independent signer host has been provisioned, designated or accepted.
   The production VPS is not an eligible substitute.
2. No separate recovery host has been provisioned, designated or accepted.
   Host-key records, runtime details, capacity evidence and operator custody are
   missing.
3. The screenshot-exposed R2 token and S3 credentials have no recorded owner
   revocation confirmation. Replacement credentials therefore remain blocked.
4. The bucket retention rules have not received independent readback confirming
   `172800` seconds for both the PostgreSQL and `prod/config/` prefixes.
5. PostgreSQL preflight, age-key custody, exact-object temporary credentials,
   first encrypted backup, checksum/retention evidence and external alert
   delivery remain outstanding.
6. The isolated recovery drill has not been completed against the first
   encrypted off-site backup. Authoritative numeric RTO/RPO requirements are
   still unavailable.
7. PR #336 requires independent human review before merge. Hosted CI must pass
   for the pushed host-automation commit.

## BILL-004 blockers

BILL-004 implementation is present in the repository, but production
deployment and financial acceptance remain blocked by:

1. The W1-10 backup, recovery and migration-safety gates above.
2. No approved production tariff, currency, quote-validity, spending-cap and
   reservation policy has been supplied.
3. No production provider activation, approved recipient, controlled call or
   provider callback/reconciliation evidence is authorized.
4. No live usage settlement or wallet debit acceptance has been authorized.
5. The exact production release, migration execution and protected deployment
   approval have not been authorized for this suspension window.

No production payment, provider request, tariff publication, migration or
wallet mutation was performed as part of this handoff.

## Exact resumption sequence

Resume only after the owner explicitly confirms the suspension is lifted:

1. Record the independent human review and all required green hosted checks for
   PR #336. Do not merge without the required review and owner approval.
2. Owner provisions or designates two separate Linux hosts, records sanitized
   host fingerprints/runtime/capacity evidence and confirms the no-cost
   boundary. Run the host scripts in plan mode first, then use separate,
   expiring approvals for any `--apply` operation.
3. Owner records R2 credential revocation confirmation and performs the exact
   retention-rule readback. Do not create replacement credentials until both
   gates are closed.
4. Independently install and accept the signer and recovery roles, establish
   pinned production-to-signer SSH and record age-key/credential custody
   references. Keep secrets and private keys out of chat, Git and logs.
5. Complete PostgreSQL preflight and one encrypted off-site backup. Verify the
   object, checksum, metadata/config coverage, retention rules and alert path
   without enabling recurring production operation prematurely.
6. Run the approved isolated W6-03 restore drill against that encrypted backup,
   measure the operation, and reconcile wallet, ledger, campaign,
   organization, tenant and foreign-key integrity. Obtain the authoritative
   RTO/RPO requirements before declaring acceptance.
7. For BILL-004, obtain the approved tariff/policy and exact release/migration
   approvals, then use the protected deployment workflow. Verify the deployed
   SHA and health before any provider or financial acceptance.
8. Conduct only the separately authorized synthetic/provider callback and
   bounded live acceptance. Record reconciliation and stop conditions; do not
   charge a wallet or place a call outside the exact approval.

## Next independent P0 candidate

The authoritative `Truevine_Voice_MVP_Workplan_v4.csv` identifies:

| Field            | Value                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------ |
| Task             | **W1-02 — Create/confirm monorepo**                                                        |
| Priority         | **P0**                                                                                     |
| Dependency       | W1-01                                                                                      |
| Acceptance       | Fresh clone runs locally                                                                   |
| Owner/lane       | Backend/DevOps                                                                             |
| Workplan status  | In Progress                                                                                |
| Current evidence | Workspaces and exact-SHA build pass; fresh-clone/local-startup evidence remains unverified |

No dedicated W1-02 branch/worktree or open PR was found during this handoff.
This is a proposed next assignment, not authorization to begin it. Confirm the
assignment and current owner before implementation.

## Source records

- `docs/w1-10-infrastructure-discovery-2026-12-18.md`
- `docs/w1-10-infrastructure-options-2026-12-18.md`
- `docs/w1-10-r2-credential-incident.md`
- `docs/w1-10-r2-bucket-evidence-2026-12-17.md`
- `docs/bill-004-voice-usage-pricing.md`
- `C:\Users\ntaph\Downloads\Truevine_Voice_MVP_Workplan_v4.csv`
