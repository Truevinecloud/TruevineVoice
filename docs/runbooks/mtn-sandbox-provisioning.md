# MTN sandbox provisioning and acceptance

This runbook provisions the isolated native sandbox described in
[ADR 0037](../adr/0037-isolated-native-mtn-sandbox.md). It is not a production
deployment procedure. Do not reuse the production organization, database,
Redis URL, PM2 names, Nginx host or MTN credentials.

## Fixed non-secret references

| Item                 | Value                                                                  |
| -------------------- | ---------------------------------------------------------------------- |
| VPS                  | `77.216.129.196`                                                       |
| Customer URL         | `https://sandbox.voice.truevinecloud.online/`                          |
| API health           | `https://sandbox.voice.truevinecloud.online/health`                    |
| MTN callback         | `https://sandbox.voice.truevinecloud.online/api/payments/mtn/callback` |
| Restricted admin URL | `https://sandbox-admin.voice.truevinecloud.online/admin`               |
| Database             | `truevine_voice_sandbox`                                               |
| Database role        | `truevine_sandbox`                                                     |
| Redis                | `127.0.0.1:6380`, service `truevine-sandbox-redis`                     |
| PM2 ports            | web `3010`, API `3011`, admin `3012`                                   |
| Application root     | `/var/www/TruevineVoice-sandbox`                                       |

The organization UUID does not exist until the supported owner-provisioning
step below. Record the UUID returned by that command; never invent or
SQL-insert it.

## Owner prerequisites

The owner performs these steps in a private administrator session:

1. Create DNS A records for both sandbox hostnames pointing to
   `77.216.129.196`. Confirm DNS resolves before proceeding.
2. Obtain separate Let's Encrypt certificates for
   `sandbox.voice.truevinecloud.online` and
   `sandbox-admin.voice.truevinecloud.online`. The provisioning workflow
   refuses to install Nginx without both certificate/key pairs.
3. Configure the GitHub `sandbox` Environment with required reviewers and
   these environment secrets/variables:
   `SANDBOX_VPS_SSH_HOST`, `SANDBOX_VPS_SSH_USER`,
   `SANDBOX_VPS_SSH_KEY`, `SANDBOX_VPS_SSH_KNOWN_HOSTS`, and optional
   `SANDBOX_VPS_SSH_PORT`. The host secret must equal the fixed VPS above.
4. Materialize the following **non-repository** secret-manager file on the VPS:
   `/etc/truevine/secrets/truevine-sandbox.env`, owned by root, mode `0600`.
   It must contain these names and real values, with no surrounding shell
   commands:

   ```text
   SANDBOX_DATABASE_PASSWORD=<secret-manager value>
   SANDBOX_REDIS_PASSWORD=<secret-manager value>
   PAYMENT_CREDENTIAL_ENCRYPTION_KEY=<base64 32-byte value>
   ```

   The provisioning script reads the file through `sudo` and never prints it.
   MTN subscription key, API user and API key remain in the secret manager until
   they are entered into the sandbox payment-provider configuration; they are
   never workflow inputs.

5. Verify the existing production health URL before requesting any sandbox
   change:
   `https://voice.truevinecloud.online/health`.

## Approval file and dry run

Immediately before a live infrastructure change, the owner creates a new
operation UUID and a private, regular `0600` approval file at:

```text
/etc/truevine/approvals/sandbox-<operation-id>.json
```

Use a private editor. Do not create it with a shell heredoc or paste it into
chat. The shape is:

```json
{
  "version": 1,
  "action": "provision",
  "environment": "sandbox",
  "operationId": "<same UUID passed to Actions>",
  "approvalReference": "<owner ticket/reference>",
  "operatorReference": "<approved operator alias>",
  "targetHost": "77.216.129.196",
  "releaseSha": "<full lowercase SHA passed to Actions>",
  "expiresAt": "<UTC time within 24 hours>"
}
```

Run the GitHub Actions **Isolated MTN sandbox provisioning** workflow first
with `dry_run=true`. It performs read-only capacity, ports, PM2, PostgreSQL,
Nginx and TLS checks. A dry run must not be treated as evidence that live
provisioning has occurred.

## Live provisioning

After reviewing the dry-run output, obtain the owner approval on the GitHub
`sandbox` Environment immediately before the change. Run the same workflow
with:

- the exact successful `main` release SHA;
- the new operation UUID;
- `dry_run=false`;
- `authorize_sandbox=true`.

The workflow verifies the SHA against successful CI, uses the fixed SSH target,
takes the operation lock, and runs only sandbox-named operations. It builds and
migrates the isolated release, starts the four sandbox PM2 processes, verifies
the loopback API and public sandbox health, then installs only the two sandbox
Nginx virtual hosts. It finally checks production health again.

If the workflow fails, do not retry with a new operation UUID. Preserve the
operation output and inspect the sandbox-only process/service state with:

```bash
node infrastructure/scripts/sandbox-diagnostics.mjs --strict
```

The diagnostics output is allowlisted and does not print `.env`, PM2
environment dumps, Redis configuration or command stderr.
When run on the VPS, a `403` for the restricted admin URL is the expected
proof that the admin allowlist is active; an allowlisted operator must later
verify the admin application returns `200`.

## Organization, owner and wallet

SSH to the sandbox deployment account after the application is healthy. Run
the existing owner provisioning workflow from the sandbox `current` release,
using a synthetic address and a private activation directory:

```bash
cd /var/www/TruevineVoice-sandbox/current
NODE_ENV=sandbox npm run provision:owner -- \
  --email <synthetic-owner-address> \
  --organization-slug mtn-sandbox-test \
  --organization-name "MTN Sandbox Test" \
  --base-url https://sandbox.voice.truevinecloud.online \
  --activation-directory /var/lib/truevine/sandbox-owner-activation
```

The command prints the organization UUID and a private activation-file path.
Deliver the single-use activation link privately to the named test user,
verify activation on the sandbox customer URL, and delete the file. Do not
paste the link, token or password into a ticket or chat.

Immediately after recording the returned UUID, create a second short-lived
approval file with `"action": "bind-organization"` and the current release
SHA, then bind it without exposing the environment file:

```bash
SANDBOX_PROVISIONING_ENABLED=1 node infrastructure/scripts/sandbox-provision.mjs \
  --bind-organization --confirm-sandbox \
  --operation-id <new-bind-operation-uuid> \
  --approval-file /var/lib/truevine/sandbox-approvals/sandbox-<new-bind-operation-uuid>.json \
  --organization-id <returned-organization-uuid>
```

The sandbox API restarts only its four named PM2 processes. Confirm
`MTN_SANDBOX_ORGANIZATION_ID` is present by checking the redacted application
readiness view; never print the environment file. Add the same UUID to the
secret-manager materialization as the non-secret
`MTN_SANDBOX_ORGANIZATION_ID` binding so a later sandbox release preserves the
tenant boundary.

The new sandbox database has no Platform Owner, so the customer Owner cannot
configure platform payment settings or perform a platform wallet adjustment.
Use the existing protected Platform Owner workflow against this sandbox target,
with a separate synthetic operator address and private activation directory:

```bash
cd /var/www/TruevineVoice-sandbox/current
install -d -m 700 /var/lib/truevine/sandbox-approvals
NODE_ENV=sandbox PLATFORM_OWNER_BOOTSTRAP_ENABLED=1 \
  npm run bootstrap:platform-owner -- \
  --environment sandbox \
  --email <synthetic-platform-owner-address> \
  --operation-id <platform-owner-operation-uuid> \
  --approval-file /var/lib/truevine/sandbox-approvals/platform-owner-<platform-owner-operation-uuid>.json \
  --activation-directory /var/lib/truevine/sandbox-platform-owner-activation
```

The private approval must name `sandbox`, database
`truevine_voice_sandbox` on `127.0.0.1:5432`, and application origin
`https://sandbox.voice.truevinecloud.online`. The command creates no usable
password; deliver its single-use activation link privately and delete the
artifact after activation. The approval directory and activation directory must
be owned by the executing deployment user, mode `0700`; the approval file must
be a regular file owned by that user, mode `0600`, outside the checkout.

For a simulated wallet, use the existing restricted sandbox Operations Admin
at `https://sandbox-admin.voice.truevinecloud.online/admin`: configure a
dedicated sandbox Platform Owner as above, then use the audited
wallet-adjustment action for the returned organization. Use an integer UGX
minor-unit amount, a new idempotency UUID and a reason identifying this
disposable acceptance run. Do not insert a `wallet_entries` row manually.
The resulting balance is a projection of the append-only ledger.

## MTN sandbox credentials and external calls

Only after the sandbox organization binding, admin readiness and the wallet
projection have been verified:

1. Obtain separate owner approval naming the exact sandbox organization UUID,
   callback URL, MTN sandbox credential reference, release SHA and operation
   UUID.
2. Enter the MTN **sandbox** credentials in the sandbox payment-provider
   settings. Verify field presence and connection status; never copy production
   credentials.
3. Configure the callback URL exactly as the fixed MTN callback above and
   activate only the `MTN_MOMO / SANDBOX` environment.
4. Re-check production readiness remains unavailable/fail-closed and that the
   production organization is not the configured sandbox organization.
5. Only then run the MTN sandbox success, failure, pending, callback,
   verification, replay, exactly-once, history and reconciliation scenarios.
   Reuse each idempotency key for retries. A timeout is ambiguous: reconcile
   the original intent and never generate a fresh key.

Record only non-secret evidence: URLs, release SHA, operation IDs,
organization UUID, payment intent/reference IDs, statuses, ledger entry IDs,
callback event IDs and the redacted readiness/isolation reports. Never record
phone numbers, API keys, subscription keys, access tokens, passwords or
connection strings.

## Rollback and cleanup

Application rollback is code-only: keep the sandbox database and ledger
history, stop only the named `truevine-sandbox-*` processes if required, and
restore a previously verified sandbox release through the same protected
workflow. Never restore production data into this database. Do not remove a
payment or wallet history row; corrections use the existing compensating
ledger/admin workflow.
