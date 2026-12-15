# BILL-003 payment integration

Status: deployed at the exact merged SHA, with disposable MTN sandbox
verification complete and authenticated production UI read-only acceptance
complete. Production MTN collection remains intentionally fail-closed. This
record is current as of 2026-12-15.

## Implemented boundary

- Customer MTN top-up initiation is organization-scoped, permission- and
  CSRF-protected, and exposed through the web BFF allowlist.
- The request is persisted before provider traffic. The server-generated MTN
  `X-Reference-Id` is durable and reused on retries.
- Active provider-environment selection is authoritative. More than one active
  MTN environment, no active environment, missing credentials, or a failed
  credential decrypt fails closed.
- Callback bodies are never treated as payment proof. Verification performs a
  provider status lookup and compares provider reference, integer amount and
  currency.
- Provider event evidence, payment attempt, wallet entry, and `SUCCEEDED`
  status are committed in one PostgreSQL transaction. The wallet entry remains
  append-only and `(organization_id, payment_intent_id)` remains the
  exactly-once credit fence.
- Reconciliation is reconstructible from PostgreSQL, claims attempts under a
  transaction lock, uses bounded exponential backoff, and records exhaustion as
  `RECONCILIATION_REQUIRED`.
- Platform Billing Admin shows unresolved payment intents alongside negative
  wallet alerts.

## Production fail-closed gates

The MTN production Collection base URL and exact token URL, Uganda account and
currency contract, callback method/routing/authentication, approved source
constraints, and reconciliation source are not verified in the repository's
contract evidence. The production adapter therefore rejects `PRODUCTION`, and
the default callback authenticator rejects public ingress.

Before production enablement, the payment owner must supply and approve:

1. the exact production Collection and token endpoints and target environment;
2. the merchant account/currency and onboarding details;
3. the callback method, routing binding and authentication/source controls;
4. the authoritative reconciliation artifact and discrepancy procedure; and
5. a separate owner authorization for activation after hosted tests pass.

Airtel remains deferred. Do not infer its contract from MTN or from the
repository's configuration field names.

## Hosted verification evidence

The acceptance evidence above is hosted CI execution. Post-change local
verification was attempted separately; it did not access production, submit a
payment, mutate a wallet, or query the production database.

| Area                                                                | Result | Evidence                                                                                                                                                               |
| ------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR quality, unit, E2E, production build, and billing browser checks | PASS   | [CI run 49566075011](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49566075011): all five jobs passed                                                    |
| Isolated payment-intents PostgreSQL suite                           | PASS   | [job 152619730980](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49566075009/job/152619730980): 1 file, 10/10 tests passed against disposable PostgreSQL |
| Main push regression gates                                          | PASS   | [CI run 49567156008](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49567156008): quality, unit, E2E, browser, and build jobs passed                      |
| Protected production deployment                                     | PASS   | [deployment run 49568121702](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49568121702), exact SHA `888e5688d19f3f39016884e114ce37c96f3572e8`            |

The payment-intents suite covered organization mismatch rejection, concurrent
idempotency creation, replay/concurrency settlement, failed and pending
non-credit paths, provider amount/currency mismatch recovery, conflict
rollback, tenant ownership, immutable historical ledger rows, and balance
projection. It passed with the disposable database guard enabled.

The hosted billing browser fixture covered customer billing details and top-up
review/cancellation, invalid amount and phone validation, pending and
successful sandbox payment status, Admin Wallets/Payments/Reconciliation/Audit
navigation, wallet-adjustment retry idempotency, tariff screens, responsive
viewports, focus handling, and no-write-on-review/cancel behavior. The uploaded
artifact contains 44 before/after screenshots:
[billing browser artifact job](https://github.com/Truevinecloud/TruevineVoice/actions/runs/49566075011/job/152618757293).

## Deployment evidence

The protected workflow verified the exact merged SHA before deployment and
reported:

- release path:
  `/var/www/TruevineVoice/releases/888e5688d19f3f39016884e114ce37c96f3572e8-1797346713234`;
- capacity checks passed before install, build, migration, and activation;
- approximately 25–26% disk utilization, more than 12 million available
  inodes, and sufficient memory/swap at the checks;
- the controlled reviewed migration step completed before activation; and
- PM2 state was saved and the workflow reported `Verified deployment`.

No separate manual migration command or direct production database access was
performed during acceptance. The deployment's reviewed migration step is part
of the approved deployment workflow; it did not create or mutate payment or
wallet records.

The deployment log contained non-blocking warnings: 13 npm audit
vulnerabilities (9 moderate, 3 high, 1 critical), a Prisma `SetNull` schema
warning, a Prisma major-version update notice, and npm peer/deprecation
warnings. They did not fail the deployment and remain follow-up work.

## Authenticated live read-only acceptance

The existing authenticated sessions were used without requesting or recording
credentials:

- customer owner: `owner@truevinecloud.online`;
- organization: `Truevine Cloud`;
- organization ID:
  `9921d679-9394-4aae-9b24-9a518803edfb`; and
- platform session: authenticated Super Admin owner on the dedicated Admin
  host.

No payment confirmation, wallet adjustment, provider activation, reconciliation
operation, tariff approval, call, or deployment was triggered.

### Customer portal — verified

- Billing loaded for the authenticated organization and displayed UGX 8,000
  available, UGX 0 reserved, and two confirmed ledger entries totalling
  UGX 8,000.
- Two pending top-up requests were visible and remained clearly distinct from
  collected funds: UGX 4,000 (`3120e415-1a3c-4e81-9c60-e7b8ec024a54`) and
  UGX 56,900 (`d2d448bf-2840-4bce-aece-d5aae0e2c86d`), both `Pending`.
- Production collection was visibly fail-closed with:
  `MTN Mobile Money is not configured for production. No payment can be submitted.`
  No payment method or mobile-number controls were exposed.
- Amount `0` was rejected. Amount `5000` reached review-only confirmation;
  the request was cancelled without submission.
- Transaction filters, pending history, and expandable ledger references were
  inspected. The adjustment filter URL included
  `type=ADJUSTMENT&status=COMPLETED`.
- Dashboard, Audio Library, Campaigns, campaign review, account/profile and
  the customer responsive layout were read-only checked. Campaign records
  remained drafts and no outbound action was started.

### Platform Admin — verified

- Overview showed 3 organizations, 2 pending requests, UGX 8,000 available
  funds, UGX 8,000 ledger total, and UGX 0 reserved.
- Wallets showed the same organization totals and two ledger rows.
- Payments showed both requests as `PENDING` with provider `Not initiated`;
  organization, request and requester identifiers were available in the
  read-only details.
- Reconciliation showed `No reconciliation alerts` and
  `No payment intents require reconciliation`; provider settlement-source
  matching remains unavailable.
- Financial audit showed wallet-adjustment and payments-viewed records with
  successful outcomes.
- Tariff management showed no tariffs for the organization. No tariff was
  created or approved.
- Desktop and 390px mobile Admin views were checked; the observed document
  width remained 390px at the mobile viewport, with no horizontal overflow.

### Browser diagnostics

The final authenticated network captures contained no completed HTTP 4xx/5xx
responses. A navigation produced an expected aborted duplicate `/api/me`
request followed by the successful 200 response; it was not an application
failure. Final console error reads were empty for both customer and Admin
tabs.

Evidence screenshots captured during this read-only pass are in
[`docs/evidence/`](evidence/):

| Surface                                                                         | Evidence                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Customer billing, mobile billing, pending history, top-up review and validation | [billing](evidence/customer-billing-desktop.png), [mobile](evidence/customer-billing-mobile.png), [pending history](evidence/customer-payment-history-pending.png), [review](evidence/customer-topup-modal-mobile.png), [validation](evidence/customer-topup-modal-validation.png)                                       |
| Customer regression surfaces                                                    | [dashboard](evidence/customer-dashboard-desktop.png), [Audio Library](evidence/customer-audio-desktop.png), [Campaigns](evidence/customer-campaigns-desktop.png), [campaign review](evidence/customer-campaign-review-desktop.png), [account](evidence/customer-account-desktop.png)                                     |
| Admin financial surfaces                                                        | [overview](evidence/admin-overview-desktop.png), [wallets](evidence/admin-wallets-desktop.png), [payments](evidence/admin-payments-desktop.png), [reconciliation](evidence/admin-reconciliation-desktop.png), [audit](evidence/admin-audit-desktop.png), [payment audit](evidence/admin-audit-payments-view-desktop.png) |
| Admin responsive and tariff surfaces                                            | [wallets mobile](evidence/admin-wallets-mobile.png), [payments mobile](evidence/admin-payments-mobile.png), [reconciliation mobile](evidence/admin-reconciliation-mobile.png), [tariffs](evidence/admin-tariffs-desktop.png), [tariffs mobile](evidence/admin-tariffs-mobile.png)                                        |

## Owner-only read-only production verification

The following single command is prepared for one authorized owner to run on the
VPS from the deployed release. It was **not run by this acceptance session**.
It reads the active release, PM2 state, the Prisma migration ledger, financial
invariants, trigger/index presence, financial audit counts, provider
configuration readiness without secrets, and rollback compatibility. It does
not run migrations, modify PostgreSQL, reload PM2, mutate a wallet, or execute
rollback.

Run it in a private SSH transcript. Do not paste `.env`, PM2 JSON, database
URLs, credential ciphertext, callback URLs, or provider credentials into chat
or an issue.

```bash
cd /var/www/TruevineVoice/current
env -u DATABASE_URL node --input-type=module <<'NODE'
import { readFileSync, readdirSync, existsSync, lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { createDatabaseClient } from '@truevine/database';

const ROOT = '/var/www/TruevineVoice';
const CURRENT = join(ROOT, 'current');
const RELEASES = join(ROOT, 'releases');
const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};
const json = (value) =>
  JSON.stringify(value, (_, item) => (typeof item === 'bigint' ? item.toString() : item));
const show = (label, value) => console.log(`${label}=${json(value)}`);
const migrationNames = (release) =>
  readdirSync(join(release, 'packages/database/prisma/migrations'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

async function main() {
  check(lstatSync(CURRENT).isSymbolicLink(), 'current is not a symlink');
  const activeRelease = realpathSync(CURRENT);
  const revision = readFileSync(join(activeRelease, 'REVISION'), 'utf8').trim();
  const ready = readFileSync(join(activeRelease, 'READY'), 'utf8').trim();
  check(/^[a-f0-9]{40}$/.test(revision), 'active REVISION is not a full SHA');
  check(ready === revision, 'active READY does not match REVISION');
  show('release', {
    path: activeRelease,
    revision,
    readyMatchesRevision: ready === revision,
  });

  const pm2 = spawnSync('pm2', ['jlist'], { cwd: ROOT, encoding: 'utf8' });
  check(pm2.status === 0, 'pm2 jlist failed');
  const processes = pm2.status === 0 ? JSON.parse(pm2.stdout) : [];
  const names = ['truevine-web', 'truevine-admin', 'truevine-api', 'truevine-worker'];
  const processReport = names.map((name) => {
    const matches = processes.filter((entry) => entry.name === name);
    check(matches.length === 1, `expected one PM2 process: ${name}`);
    const env = matches[0]?.pm2_env ?? {};
    const expectedCwd = join(activeRelease, 'apps', name.slice('truevine-'.length));
    const cwdMatches = env.pm_cwd === expectedCwd;
    const versionMatches = env.APP_VERSION === revision;
    const stable =
      env.status === 'online' &&
      Number.isFinite(env.pm_uptime) &&
      Date.now() - env.pm_uptime >= 10_000;
    check(cwdMatches, `${name} is not running from the active release`);
    check(versionMatches, `${name} APP_VERSION does not match REVISION`);
    check(stable, `${name} is not online/stable`);
    return {
      name,
      status: env.status,
      appVersionMatches: versionMatches,
      cwdMatches,
      stable,
      uptimeSeconds: Number.isFinite(env.pm_uptime)
        ? Math.max(0, Math.round((Date.now() - env.pm_uptime) / 1000))
        : null,
    };
  });
  show('pm2', processReport);

  const releaseMigrations = migrationNames(activeRelease);
  let appliedMigrationNames = new Set();
  const readyReleases = readdirSync(RELEASES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => /^[a-f0-9]{40}-[0-9]+$/.test(name))
    .filter((name) => existsSync(join(RELEASES, name, 'READY')));
  const readyBySha = new Map();
  for (const name of readyReleases) {
    const sha = name.slice(0, 40);
    readyBySha.set(sha, [...(readyBySha.get(sha) ?? []), name]);
  }
  const duplicateReadyShas = [...readyBySha.entries()]
    .filter(([, releases]) => releases.length > 1)
    .map(([sha]) => sha);
  check(duplicateReadyShas.length === 0, 'duplicate READY release SHA is rollback-ambiguous');

  loadEnvFiles({ cwd: activeRelease });
  const database = createDatabaseClient(requireEnv('DATABASE_URL'), { log: [] });
  try {
    await database.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY',
      );
      await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15000'");

      const migrationRows = await tx.$queryRawUnsafe(`
        SELECT migration_name, finished_at, rolled_back_at, applied_steps_count
        FROM "_prisma_migrations"
        ORDER BY started_at, migration_name
      `);
      const applied = new Set(
        migrationRows
          .filter((row) => row.finished_at !== null && row.rolled_back_at === null)
          .map((row) => row.migration_name),
      );
      appliedMigrationNames = applied;
      const failed = migrationRows
        .filter((row) => row.finished_at === null && row.rolled_back_at === null)
        .map((row) => row.migration_name);
      const rolledBack = migrationRows
        .filter((row) => row.rolled_back_at !== null)
        .map((row) => row.migration_name);
      const pending = releaseMigrations.filter((name) => !applied.has(name));
      const ledgerOnly = [...applied].filter((name) => !releaseMigrations.includes(name));
      check(failed.length === 0, `unfinished migrations: ${failed.join(', ')}`);
      check(rolledBack.length === 0, `rolled-back migrations: ${rolledBack.join(', ')}`);
      check(pending.length === 0, `pending migrations: ${pending.join(', ')}`);
      check(ledgerOnly.length === 0, `ledger migrations absent from release: ${ledgerOnly.join(', ')}`);
      show('migrations', {
        releaseCount: releaseMigrations.length,
        appliedCount: applied.size,
        pending,
        failed,
        rolledBack,
        ledgerOnly,
      });

      const organizations = await tx.$queryRawUnsafe(`
        WITH wallets AS (
          SELECT organization_id, COUNT(*)::int AS wallet_entries,
                 COALESCE(SUM(amount_minor), 0)::bigint AS balance_minor
          FROM wallet_entries
          GROUP BY organization_id
        ), topups AS (
          SELECT organization_id, COUNT(*)::int AS pending_topups,
                 COALESCE(SUM(amount_minor), 0)::bigint AS pending_minor
          FROM top_up_requests
          GROUP BY organization_id
        ), intents AS (
          SELECT organization_id, COUNT(*)::int AS unresolved_intents,
                 COALESCE(SUM(amount_minor), 0)::bigint AS unresolved_minor
          FROM payment_intents
          WHERE status IN ('PENDING', 'INITIATED', 'VERIFYING', 'RECONCILIATION_REQUIRED')
          GROUP BY organization_id
        )
        SELECT o.id::text AS organization_id, o.slug, o.name,
               COALESCE(w.wallet_entries, 0)::int AS wallet_entries,
               COALESCE(w.balance_minor, 0)::bigint AS balance_minor,
               COALESCE(t.pending_topups, 0)::int AS pending_topups,
               COALESCE(t.pending_minor, 0)::bigint AS pending_minor,
               COALESCE(i.unresolved_intents, 0)::int AS unresolved_intents,
               COALESCE(i.unresolved_minor, 0)::bigint AS unresolved_minor
        FROM organizations o
        LEFT JOIN wallets w ON w.organization_id = o.id
        LEFT JOIN topups t ON t.organization_id = o.id
        LEFT JOIN intents i ON i.organization_id = o.id
        ORDER BY o.slug
      `);
      show('organizations', organizations);

      const financial = (
        await tx.$queryRawUnsafe(`
          SELECT
            (SELECT COUNT(*)::int FROM wallet_entries
             WHERE amount_minor = 0 OR currency <> 'UGX') AS invalid_wallet_rows,
            (SELECT COUNT(*)::int FROM top_up_requests
             WHERE amount_minor <= 0 OR currency <> 'UGX') AS invalid_top_up_rows,
            (SELECT COUNT(*)::int FROM payment_intents
             WHERE amount_minor <= 0 OR currency <> 'UGX') AS invalid_payment_rows,
            (SELECT COUNT(*)::int FROM payment_intents
             WHERE status NOT IN
               ('PENDING', 'INITIATED', 'VERIFYING', 'SUCCEEDED', 'FAILED',
                'EXPIRED', 'RECONCILIATION_REQUIRED')) AS unknown_payment_statuses,
            (SELECT COUNT(*)::int
             FROM payment_intents pi
             LEFT JOIN wallet_entries we
               ON we.organization_id = pi.organization_id
              AND we.payment_intent_id = pi.id
             WHERE pi.status = 'SUCCEEDED' AND we.id IS NULL) AS succeeded_without_credit,
            (SELECT COUNT(*)::int
             FROM wallet_entries we
             JOIN payment_intents pi
               ON pi.organization_id = we.organization_id
              AND pi.id = we.payment_intent_id
             WHERE pi.status <> 'SUCCEEDED') AS credit_without_succeeded,
            (SELECT COUNT(*)::int FROM (
               SELECT organization_id, reference
               FROM wallet_entries
               GROUP BY organization_id, reference
               HAVING COUNT(*) > 1
             ) duplicates) AS duplicate_wallet_references,
            (SELECT COUNT(*)::int FROM (
               SELECT organization_id, payment_intent_id
               FROM wallet_entries
               WHERE payment_intent_id IS NOT NULL
               GROUP BY organization_id, payment_intent_id
               HAVING COUNT(*) > 1
             ) duplicate_credits) AS duplicate_payment_credits,
            (SELECT COUNT(*)::int
             FROM security_audit_events sae
             LEFT JOIN organizations o ON o.id = sae.organization_id
             WHERE o.id IS NULL) AS orphan_financial_audit_rows
        `)
      )[0];
      show('financialInvariants', financial);
      for (const [key, value] of Object.entries(financial)) {
        check(Number(value) === 0, `${key}=${value}`);
      }

      const unresolved = await tx.$queryRawUnsafe(`
        SELECT status, COUNT(*)::int AS count,
               COALESCE(SUM(amount_minor), 0)::bigint AS amount_minor
        FROM payment_intents
        WHERE status IN ('PENDING', 'INITIATED', 'VERIFYING', 'RECONCILIATION_REQUIRED')
        GROUP BY status
        ORDER BY status
      `);
      check(unresolved.length === 0, 'payment intents require reconciliation');
      show('unresolvedPaymentIntents', unresolved);

      const triggers = await tx.$queryRawUnsafe(`
        WITH expected(table_name, trigger_name) AS (VALUES
          ('wallet_entries', 'wallet_entries_append_only'),
          ('wallet_entries', 'wallet_entries_no_truncate'),
          ('top_up_requests', 'top_up_requests_append_only'),
          ('top_up_requests', 'top_up_requests_no_truncate'),
          ('security_audit_events', 'security_audit_events_no_update_delete'),
          ('security_audit_events', 'security_audit_events_no_truncate'),
          ('identity_audit_events', 'identity_audit_events_no_update_delete'),
          ('identity_audit_events', 'identity_audit_events_no_truncate')
        )
        SELECT e.table_name, e.trigger_name,
               (p.oid IS NOT NULL) AS present,
               COALESCE(p.tgenabled = 'O', false) AS enabled
        FROM expected e
        LEFT JOIN pg_trigger p
          ON p.tgrelid = to_regclass(format('public.%I', e.table_name))
         AND p.tgname = e.trigger_name
         AND NOT p.tgisinternal
        ORDER BY e.table_name, e.trigger_name
      `);
      show('appendOnlyTriggers', triggers);
      for (const trigger of triggers) {
        check(trigger.present === true && trigger.enabled === true,
          `missing/disabled trigger ${trigger.table_name}.${trigger.trigger_name}`);
      }

      const constraints = await tx.$queryRawUnsafe(`
        WITH expected(name) AS (VALUES
          ('wallet_entries_organization_id_reference_key'),
          ('wallet_entries_organization_id_payment_intent_id_key'),
          ('wallet_entries_organization_id_payment_intent_id_fkey'),
          ('payment_intents_organization_id_idempotency_key_key'),
          ('payment_attempts_payment_intent_id_attempt_no_key'),
          ('payment_provider_events_provider_environment_provider_event_id_key')
        )
        SELECT e.name,
               EXISTS (
                 SELECT 1 FROM pg_constraint c WHERE c.conname = e.name
               ) OR EXISTS (
                 SELECT 1
                 FROM pg_class c
                 JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'public' AND c.relname = e.name
               ) AS present
        FROM expected e
        ORDER BY e.name
      `);
      show('financialConstraints', constraints);
      for (const constraint of constraints) {
        check(constraint.present === true, `missing constraint/index ${constraint.name}`);
      }

      const providerConfigurations = await tx.$queryRawUnsafe(`
        SELECT provider::text, environment::text, active,
               (credentials_ciphertext IS NOT NULL) AS credentials_configured,
               cardinality(credential_fields)::int AS credential_field_count,
               (callback_url IS NOT NULL) AS callback_configured
        FROM payment_provider_configurations
        ORDER BY provider, environment
      `);
      show('providerConfigurationsRedacted', providerConfigurations);

      const audit = await tx.$queryRawUnsafe(`
        SELECT action, outcome, COUNT(*)::int AS count
        FROM security_audit_events
        WHERE action LIKE 'platform.billing.%'
        GROUP BY action, outcome
        ORDER BY action, outcome
      `);
      show('financialAuditCounts', audit);
    });
  } finally {
    await database.$disconnect();
  }

  const rollbackCode = readFileSync(join(activeRelease, 'infrastructure/scripts/deploy.mjs'), 'utf8');
  const rollbackSkipsMigrations =
    /migrate:\s*rollback\s*\?\s*\(\)\s*=>\s*\{\}/s.test(rollbackCode);
  check(rollbackSkipsMigrations, 'rollback code does not prove migrations are skipped');
  const rollbackCandidates = readyReleases
    .filter((name) => realpathSync(join(RELEASES, name)) !== activeRelease)
    .map((name) => {
      const release = realpathSync(join(RELEASES, name));
      const sha = readFileSync(join(release, 'REVISION'), 'utf8').trim();
      const releaseMigrationNames = migrationNames(release);
      const missingFromLedger = releaseMigrationNames.filter(
        (migration) => !appliedMigrationNames.has(migration),
      );
      check(readFileSync(join(release, 'READY'), 'utf8').trim() === sha,
        `rollback candidate READY does not match REVISION: ${name}`);
      check(missingFromLedger.length === 0,
        `rollback candidate has unknown migration files: ${name}`);
      return { name, sha, migrationCount: releaseMigrationNames.length, missingFromLedger };
    });
  check(rollbackCandidates.length > 0, 'no distinct READY rollback candidate found');
  show('rollbackCompatibility', {
    rollbackSkipsMigrations,
    duplicateReadyShas,
    candidates: rollbackCandidates,
  });

  if (failures.length > 0) {
    console.error('VERIFICATION=FAIL');
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('VERIFICATION=PASS');
  }
}

main().catch((error) => {
  console.error(`VERIFICATION=ERROR ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
NODE
```

Record the command's `VERIFICATION=PASS` output and its redacted result blocks
with the owner approval. If it reports any failure, stop; do not run
`prisma migrate deploy`, `migrate resolve`, `db push`, a write query, or a
rollback to make the result green.

## Acceptance status

| Criterion                                     | Status                          | Reason                                                                                                                                              |
| --------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| BILL-003 implementation and sandbox lifecycle | PASS                            | Hosted unit, HTTP, PostgreSQL, and browser evidence passed                                                                                          |
| Exact-SHA production deployment               | PASS                            | Protected deployment verified merged SHA `888e5688...`                                                                                              |
| Live API/infrastructure health                | PASS                            | Health endpoint reported production, PostgreSQL up, Redis up, and exact version                                                                     |
| Live public navigation/authentication gates   | PASS                            | Homepage, terms, customer gate, and Admin gate reached without browser errors                                                                       |
| Live authenticated customer/Admin billing UX  | PASS                            | Existing authenticated owner sessions verified customer and Super Admin read-only billing surfaces                                                  |
| Live payment-unavailable behavior             | PASS                            | Customer UI remained fail-closed and exposed no production collection controls                                                                      |
| Production financial UI baseline              | PASS                            | Customer and Admin read-only views agreed on UGX 8,000 ledger/available, UGX 0 reserved, and two pending requests totalling UGX 60,900              |
| Production SQL financial/release invariants   | NOT VERIFIED                    | The prepared read-only VPS command still requires owner execution; no production database query was run here                                        |
| MTN production collection readiness           | BLOCKED                         | Provider contracts, credentials, callbacks, reconciliation source, and activation approval are missing                                              |
| Real payment acceptance                       | NOT RUN                         | Deliberately prohibited while production contract and activation gates remain incomplete                                                            |
| Authenticated live regression coverage        | PASS                            | Dashboard, Audio Library, Campaigns, campaign review, account/profile, Admin financial screens, tariffs and responsive views were read-only checked |
| Rollback readiness                            | STATIC PASS / LIVE NOT VERIFIED | Code path and release checks are documented; no live rollback rehearsal was authorized                                                              |

## Required follow-up before MTN activation

Do not activate MTN production or submit a real payment until the payment owner
records all of the following:

1. verified production Collection and token endpoints;
2. merchant account, Uganda currency, and onboarding confirmation;
3. callback method, routing, authentication, and source controls;
4. authoritative reconciliation source and discrepancy procedure;
5. owner-approved credentials installed through the secrets process;
6. the owner-run read-only production verification command above with
   `VERIFICATION=PASS`;
7. an authenticated live customer/Admin read-only acceptance pass; and
8. explicit owner authorization for provider activation and a controlled
   payment test.

The controlled real-payment plan, once those gates are met, is: activate only
the approved MTN production configuration; use one owner-approved isolated
customer test request for a fixed UGX amount; capture provider reference,
callback/status evidence, payment-attempt/event rows, resulting single ledger
entry and audit record; verify replay does not add credit; and stop for manual
reconciliation on any mismatch. This plan is documented only and was not
executed.

No Airtel work and no BILL-004 work is included in this acceptance.
