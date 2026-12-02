# W2-03 production fixture owner authorization request

**Decision requested.** Confirm the proposed scope and nominate the custodian and deadline. This draft is for review. Each operator action requires its own signed approval tied to the exact active production release, database fingerprint, inventory digest and operation IDs. Use the private-file signing procedure in the [execution runbook](https://github.com/Truevinecloud/TruevineVoice/blob/ea604eb2148f2b52b96b2892e6be3def198257e2/docs/runbooks/production-test-account-execution.md).

| Owner decision | Proposed scope |
| --- | --- |
| Batch | Approve the exact eleven named identities in the deployed CLI inventory. Ten are managed by the rollout. Confirm the immutable bootstrap owner's status and the preserved admin before any provisioning. Any bootstrap or initialization requires its own authorization and reconciliation. |
| Primary synthetic tenant | Approve `truevoice-testing` for the five customer role fixtures and the two suppressed fictional contacts. The five managed platform operators have no customer memberships. |
| Foreign synthetic tenant | Identify a separate, already-owned synthetic tenant by its exact UUID in the private approval. Confirm the test users have no memberships there and that it contains no real customer data. Stop if this fixture is unavailable. |
| Custodian and expiry | Nominate the custodian, approve a non-secret custodian reference and set the exact UTC fixture expiry. Arrange a separately signed retirement action by that time. |
| Verification | Approve separate database verification and signed HTTP sign-in and read-only permission checks. Custodians accept terms through the normal interface. Record membership scope, foreign-tenant denial and logout invalidation. |
| Retirement | Approve a separately signed `disable` action for the exact batch. Suspend the ten managed users, revoke their sessions and expire unused reset tokens. Preserve the existing admin, bootstrap owner, tenant and contact records, and append-only audit. Verify stale sessions and new sign-ins fail for the retired users. |

Before live use, confirm MVP specification sections 23–24, the exact deployed SHA, host trust-key installation, fixture-tenant ownership and the audit evidence from the hosted rehearsal. Record operation IDs, deadline, outcomes and audit references in the private operator register. The expiry bounds operator verification. Account access ends when the separately approved retirement runs.

The proposal covers synthetic data and read-only acceptance checks. Any separate mutation test, data deletion or billable operation requires its own scope decision.
