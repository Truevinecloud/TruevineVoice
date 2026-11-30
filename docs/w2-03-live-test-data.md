# W2-03 live test data policy

**Status: In Progress.** The authoritative workplan row requires named test accounts and a cleanup policy, with W2-01 as its dependency. The workplan was recovered from the repository history. The signed MVP specification sections 23–24 were unavailable during this change. Confirm the policy against those sections before live acceptance.

The existing [production test-account executor](runbooks/production-test-account-execution.md) owns this lifecycle. A signed action provisions the named batch into a dedicated organization with a sole owner. A separately authorized existing synthetic organization supplies the foreign-tenant boundary for access tests.

## Fixture tracking and retirement

- A provision action signs the fixture custodian reference and UTC expiry. The transaction commits the named accounts, memberships, primary synthetic tenant and two suppressed contacts together with their batch audit. The fixtures use reserved fictional North American numbers with no voice consent and explicit SMS denial.
- The append-only batch audit binds the custodian reference, deadline and exact tenant, user and contact IDs. Verification checks fixture scope, suppression and consent state. It fails closed on drift or expiry. HTTP verification stops at the earlier of the action deadline and fixture deadline.
- The custodian obtains a separate signed disable approval and retires access by the deadline. Disable suspends the ten managed accounts, revokes sessions and expires outstanding reset tokens. It preserves the pre-existing admin, immutable bootstrap owner, tenant records and audit trail. Application sign-in is blocked when the signed retirement runs. The deadline itself applies to the operator workflow.
- Record the provision and retirement operation UUIDs, exact release SHA, custodian reference, deadline and evidence for allowed access, foreign-tenant denial and stale-session rejection. Keep passwords and customer data out of the register.

## Dependency and live acceptance

The previously deployed release's [exact-main CI](https://github.com/Truevinecloud/TruevineVoice/actions/runs/46378726685) passed the 63-test tenant-isolation suite, including HTTP tenant boundaries. Hosted W2-01 evidence supports the fixture workflow. Keep W2-01's live and broader RBAC acceptance open wherever unverified.

W2-03 acceptance requires the owner to approve the exact production release and separately approve the batch, custodian, deadline, proven foreign synthetic tenant and retirement. Authorized custodians must verify real sign-in, current terms, isolated organization access, fixture tracking and stale-session denial after retirement. Preserve audit references and keep the task In Progress until that evidence exists.
