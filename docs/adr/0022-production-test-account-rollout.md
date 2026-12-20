# ADR 0022: Explicit operator workflow for production test accounts

Status: owner-authorization implementation proposed in PR; not deployed or exercised on production.

Commercial prelaunch does not turn the public deployment into development.
Keep the existing isolated seeder, immutable first-owner bootstrap and deployment
workflow unchanged. Use a separate disabled-by-default Linux operator CLI,
never an endpoint/startup/deploy hook. Approved active release markers, exact
production origin, action-specific expiring owner signatures, inventory/release/
operation binding, current owner credentials, database name and PostgreSQL system
identifier are mandatory. Private JSON files use the existing protected bootstrap
reader. A signature is owner authorization and is explicitly not independent
security review. Each canonical signature binds every approval field, including
the exact account inventory digest, credential reference and target fingerprint.
The verifier reads an Ed25519 public key only from the root-owned, non-writable
`/etc/truevine/test-account-rollout-owner-public.der`; an operator cannot replace
the trust key via a CLI argument or environment override. Successful bootstrap
and provisioning audits record the key ID and approval digest. Initialize, verify
and HTTP actions consume their action UUID in the append-only identity audit; a
failed/uncertain action requires a fresh, separately signed UUID after
reconciliation. Provision retries remain fenced by their durable batch operation.

First-owner creation delegates to ADR 0014's mechanism. Its one-time token is
consumed privately through the existing audited CSRF-protected HTTP completion
contract with a custodian-controlled password; no emailed/tester-facing link or
alternate bootstrap/claim is introduced. Existing owner/password conflicts refuse.

The other ten accounts, primary synthetic tenant and its two suppressed
synthetic contacts commit together with append-only identity audits. The foreign
tenant is an existing, separately approved synthetic organization with its own
owner. The completed provision audit uses the approved
operation UUID as its database primary key: existing uniqueness plus a fixed
advisory transaction lock and serializable preflight fence retries/concurrency
without a new schema. That record binds exact role/user/tenant IDs, inventory,
bootstrap and initial release. A later approved active tool release may verify or
disable the original batch by its initial release and operation provenance.
The same preflight is available as `provision --dry-run`; it performs no
database writes and does not consume the provision audit UUID, so a rehearsal
cannot be mistaken for a committed fixture.
Unrelated matching emails/slugs are never adopted. No audit or claim is deleted.

W2-03 binds a custodian reference and UTC fixture expiry to each signed provision
action and stores those fields and tenant-scoped contact IDs in the batch audit.
Once expired, the batch cannot be provisioned again or used for CLI verification.
HTTP verification observes the earlier of the action and fixture deadlines.
An operator separately signs and runs `disable` to retire account access by the
fixture deadline. The fixture timestamp does not automatically suspend accounts.
The retirement audit records that the synthetic records were retained.

Actual native HTTP verification is separate from database verification. It checks
deployed version before sending credentials, uses private isolated jars, refuses
redirects/failed TLS/throttling/missing terms, and records safe results only.
It does not assert privileged mutations, absent product surfaces or browser UI
success. Synthetic test mode permits loopback HTTP only under explicit disposable
target opt-in; production HTTPS settings remain unchanged.

Disable suspends the ten batch-owned identities and revokes their auth sessions,
tokens and fixture-scoped support rows. Authentication revocation also invalidates
other support contexts without tenant-unscoped row mutation. Existing QA Owner and
the sole bootstrap owner are preserved; owner retirement requires separate lifecycle
authorization. Code rollback never rolls back identities/audits/claim. Unknown
commit outcomes are reconciled, not blindly retried with fresh operation IDs.

No schema/migration, dependency, permission grant or production deployment
workflow change is required. The CI disposable PostgreSQL fixture will run the
Linux CLI rehearsal with protected temporary files and a loopback HTTPS endpoint.
The owner must separately authorize deployment of this policy change and install
the public key through the root-owned host configuration path. That process does
not assert or substitute an independent security reviewer. No production account
write is authorized by this ADR or PR.
