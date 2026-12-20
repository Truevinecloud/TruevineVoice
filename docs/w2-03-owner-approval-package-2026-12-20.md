# W2-03 owner-approval package — unsigned

Date prepared: 2026-12-20
Status: **Draft only. No owner signature is present. No production action is authorized.**

This package is the declaration to complete privately with the exact deployed
release, production database fingerprint, operation UUIDs, custodian, expiry
and foreign synthetic-tenant UUID. Do not put the completed approval,
credentials, database URL, private key, signature or activation artifact in Git,
chat, CI or logs. The owner signature authorizes only the named action; it is
not an independent security review.

## Requested declaration

I, the project owner, approve the following **synthetic, non-customer W2-03
fixture** on the exact deployed release named below:

- action: `provision` after a successful `provision --dry-run`;
- release SHA: `<exact active 40-character SHA>`;
- initial provisioning SHA: `<same exact SHA>`;
- provision operation UUID: `<stable UUID>`;
- bootstrap operation UUID: `<existing immutable bootstrap UUID>`;
- owner actor UUID: `<initialized qa-platform-owner UUID>`;
- preserved admin UUID and organization UUID: `<read-only approved values>`;
- foreign synthetic organization UUID: `<exact owner-approved existing UUID>`;
- custodian reference: `<non-secret uppercase reference>`;
- fixture expiry: `<canonical future UTC timestamp with milliseconds>`;
- approval, operator, credential and rehearsal references: `<distinct references>`.

I confirm that the primary fixture organization is the dedicated
`truevoice-testing` organization and that the foreign organization is already
owned synthetic data with no genuine customer records. I authorize no other
tenant, identity, record, provider, payment, wallet, call, SMS or deletion
operation. I separately approve `verify`, `http` and `disable` actions with
fresh operation UUIDs and signatures. The owner signature is to be produced
privately with the pinned Ed25519 key; it is intentionally absent here.

Owner name: `<private owner identity>`
Owner decision timestamp: `<UTC timestamp>`
Signature file/key ID: `<private signing evidence reference>`
Signature: **not supplied**

## Exact fixture scope

### Accounts

The immutable inventory digest is produced by:

```sh
npm run rollout:test-accounts -- inventory
```

The eleven fictional identities are:

| Email | Scope | Role | Provision action |
| --- | --- | --- | --- |
| `qa-platform-owner@truevoice.com` | platform | `PLATFORM_OWNER` | Existing immutable bootstrap only |
| `qa-owner@truevoice.com` | `truevoice-testing` | `OWNER` | Create |
| `qa-admin@truevoice.com` | `truevoice-testing` | `ADMIN` | Create |
| `qa-campaign-manager@truevoice.com` | `truevoice-testing` | `CAMPAIGN_MANAGER` | Create |
| `qa-billing@truevoice.com` | `truevoice-testing` | `BILLING` | Create |
| `qa-viewer@truevoice.com` | `truevoice-testing` | `VIEWER` | Create |
| `qa-operations-admin@truevoice.com` | platform | `OPERATIONS_ADMIN` | Create |
| `qa-billing-admin@truevoice.com` | platform | `BILLING_ADMIN` | Create |
| `qa-support-admin@truevoice.com` | platform | `SUPPORT_ADMIN` | Create |
| `qa-technical-admin@truevoice.com` | platform | `TECHNICAL_ADMIN` | Create |
| `qa-auditor@truevoice.com` | platform | `AUDITOR` | Create |

`admin@truevoice.com` is outside the batch and is preserved unchanged. Existing
matching emails, slugs, memberships, role assignments or changed credentials
are conflicts and stop the action; they are never adopted or repaired.

### Synthetic records

The provision transaction creates exactly two contacts in
`truevoice-testing`:

| Label | E.164 destination | Voice consent | SMS consent | Suppression |
| --- | --- | --- | --- | --- |
| `W2-03 Synthetic Contact 01` | `+12025550100` | none | `false` | immediate |
| `W2-03 Synthetic Contact 02` | `+12025550101` | none | `false` | immediate |

No groups, audio assets, campaigns, recipients, calls, payments, wallet
entries, provider events or SMS operations are created by this workflow.

## Intended commands

The operator loads the existing production environment through the protected
private mechanism. Passwords and `DATABASE_URL` are never command arguments.
Each command uses a separate signed approval file and the same private
credential file reference:

```sh
npm run rollout:test-accounts -- provision \
  --approval /absolute/private/w2-03-provision.signed.json \
  --credentials /absolute/private/w2-03-credentials.json \
  --dry-run --confirm-production
```

Only after the dry-run result is reviewed:

```sh
npm run rollout:test-accounts -- provision \
  --approval /absolute/private/w2-03-provision.signed.json \
  --credentials /absolute/private/w2-03-credentials.json \
  --confirm-production

npm run rollout:test-accounts -- verify \
  --approval /absolute/private/w2-03-verify.signed.json \
  --credentials /absolute/private/w2-03-credentials.json \
  --confirm-production

npm run rollout:test-accounts -- http \
  --approval /absolute/private/w2-03-http.signed.json \
  --credentials /absolute/private/w2-03-credentials.json \
  --confirm-production

npm run rollout:test-accounts -- disable \
  --approval /absolute/private/w2-03-disable.signed.json \
  --credentials /absolute/private/w2-03-credentials.json \
  --confirm-production
```

Bootstrap and owner initialization are not implicit. If the immutable owner
does not already exist, they require separate owner-signed `bootstrap` and
`initialize` approvals and the existing protected bootstrap procedure.

## Expected database changes

The dry-run must make **zero** database changes, including audit rows. The
committed provision transaction is expected to add:

- one `Organization` with slug `truevoice-testing`;
- ten users (the Platform Owner is separate);
- five organization memberships;
- five platform-role assignments;
- two suppressed contacts;
- ten `test_rollout.account_created` identity audits and one
  `test_rollout.provisioned` batch audit containing exact IDs, inventory,
  release, isolation organization and fixture expiry.

All writes commit atomically or none commit. The batch audit operation UUID is
the durable idempotency fence. A retry reuses that UUID and verifies the exact
batch; it never creates a duplicate or repairs drift.

## Cleanup and rollback

`disable` is separately signed and does not delete records. It:

1. suspends only the ten provenance-bound managed accounts;
2. revokes their authentication sessions;
3. expires their unused reset tokens;
4. revokes fixture-scoped support sessions;
5. appends a retained-fixture disable audit.

The bootstrap owner, preserved admin, organization, contacts, assignments,
passwords, claim and audit history remain intact. An expired fixture does not
automatically suspend accounts; the custodian must execute the separately
approved disable action. An uncertain commit is reconciled by operation UUID
before retrying. Application rollback does not roll back database identities.

## Safety controls

- Production requires `NODE_ENV=production`, exact HTTPS origin, exact active
  release markers, exact PostgreSQL database/system identifier, explicit
  `--confirm-production`, rollout opt-in and a valid action-bound Ed25519
  signature from the root-pinned public key.
- Private files use the established protected reader and Linux 0700/0600
  custody rules. The owner private key is outside the repository; the verifier
  trusts only `/etc/truevine/test-account-rollout-owner-public.der`.
- Contacts use reserved fictional numbers, have no voice consent and are
  suppressed with SMS denial. The HTTP verifier performs read-only probes and
  does not fabricate terms acceptance.
- The workflow has no provider dispatch, call initiation, SMS send, payment,
  wallet mutation, campaign execution or genuine-customer lookup path.
- Any unexpected existing identity, organization, membership, provider
  configuration, release, target fingerprint, terms state, throttle or tenant
  response stops the procedure and preserves redacted evidence.

## External requirements before production execution

1. Owner supplies the completed private declaration and separate signatures.
2. The exact reviewed release passes protected CI and is deployed through the
   protected production workflow.
3. The root-owned public key is installed on the production host.
4. An authorized read-only preflight confirms the preserved admin, immutable
   bootstrap claim, candidate-email conflicts, primary organization state and
   the exact foreign synthetic tenant UUID.
5. The custodian supplies private credentials and accepts current terms through
   the normal interface.
6. The custodian records allowed reads, foreign-tenant denial, logout/stale
   session denial and the authorized retirement evidence.

Until these conditions and the signed approvals exist, W2-03 remains
**In Progress**.
