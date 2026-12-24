# Truevine Voice - architecture decision records

Each file in this directory records one architectural decision in the format
recommended by Michael Nygard's ADR process.

Naming: `NNNN-short-kebab-title.md`, numbered sequentially and never reused.

## Index

| #                                                                 | Decision                                                 | Status                                                                                        |
| ----------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [0001](./0001-modular-monolith.md)                                | Start as a modular monolith                              | Accepted                                                                                      |
| [0002](./0002-runtime-and-toolchain-versions.md)                  | Node, TypeScript and framework version policy            | Accepted                                                                                      |
| [0003](./0003-postgresql-system-of-record.md)                     | PostgreSQL is the system of record; Redis is not         | Accepted                                                                                      |
| [0004](./0004-github-actions-ci.md)                               | CI E2E tests run the real Compose stack                  | Accepted                                                                                      |
| [0005](./0005-production-deployment.md)                           | CI-gated release directories and PM2 deployment          | Accepted; VPS adoption pending                                                                |
| [0006](./0006-tenancy-core-schema.md)                             | Tenancy enforced by composite keys, not queries          | Accepted                                                                                      |
| [0011](./0011-reviewed-deployment-migrations.md)                  | Apply reviewed migrations before activation              | Accepted                                                                                      |
| [0012](./0012-customer-billing-ledger.md)                         | Customer billing ledger and pending top-up requests      | Proposed                                                                                      |
| [0013](./0013-platform-operations-admin.md)                       | Platform Operations Admin emergency stops                | Accepted for implementation                                                                   |
| [0014](./0014-first-platform-owner-bootstrap.md)                  | Audited singleton first Platform Owner bootstrap         | Local implementation; production approval withheld                                            |
| [0015](./0015-read-only-technical-admin.md)                       | Read-only Technical Admin platform role                  | Accepted for implementation; production approval withheld                                     |
| [0016](./0016-read-only-auditor.md)                               | Read-only Auditor platform role                          | Accepted for implementation; production approval withheld                                     |
| [0017](./0017-provider-neutral-telephony-port-and-call-domain.md) | Provider-neutral telephony port and pure call domain     | Accepted for implementation                                                                   |
| [0023](./0023-campaign-draft-preparation.md)                      | Campaign draft preparation separated from execution      | Proposed with W3-03                                                                           |
| [0024](./0024-payment-provider-credential-configuration.md)       | Payment-provider credential configuration                | Proposed; production approval withheld                                                        |
| [0026](./0026-fail-closed-worker-commercial-registration.md)      | Fail-closed worker commercial registration               | Accepted for implementation; production activation approval withheld                          |
| [0027](./0027-fail-closed-api-provider-wiring.md)                 | Fail-closed API provider wiring                          | Accepted for implementation; provider activation withheld                                     |
| [0028](./0028-admin-voice-provider-configuration.md)              | Narrow Admin access to voice-provider configuration      | Accepted; activation later governed by [0029](./0029-voice-provider-activation-governance.md) |
| [0029](./0029-voice-provider-activation-governance.md)            | Platform Owner voice-provider activation governance      | Accepted for implementation; production gate opt-in                                           |
| [0030](./0030-voice-provider-credential-lifecycle.md)             | Voice credential rotation and re-encryption lifecycle    | Accepted for implementation                                                                   |
| [0033](./0033-platform-tariff-administration.md)                  | Platform tariff administration authority                 | Accepted                                                                                      |
| [0034](./0034-deployment-capacity-protection.md)                  | Fail-closed deployment capacity protection               | Accepted for implementation                                                                   |
| [0037](./0037-isolated-native-mtn-sandbox.md)                     | Isolated native-VPS MTN sandbox                          | Accepted for implementation                                                                   |
| [0038](./0038-mtn-sandbox-acceptance-boundary.md)                 | MTN sandbox acceptance boundary                          | Proposed; owner approval required                                                             |
| [0039](./0039-manual-onboarding-database-invariants.md)           | Manual onboarding database invariants                    | Accepted for Phase C implementation                                                           |
| [0040](./0040-public-ecr-docker-library-mirror.md)                | Public ECR Docker Official Images mirror                 | Accepted for CI recovery                                                                      |
| [0041](./0041-voice-usage-pricing-snapshots.md)                   | Retain approved voice pricing in immutable usage history | Accepted for implementation; production tariff approval withheld                              |
| [0042](./0042-campaign-activation-idempotency.md)                 | Durable campaign activation request identity             | Accepted for implementation; production migration review required                             |
| [0043](./0043-platform-tariff-creator-provenance.md)              | Platform and tenant tariff creator provenance            | Accepted; production migration review required                                                |
| [0044](./0044-temporary-migration-safety-recovery.md)             | Temporary migration-safety recovery workstation          | Proposed; owner, technical and security approval required                                     |

## When to write an ADR

Write one when a decision is hard to reverse, affects more than one workspace,
or would be surprising to a future reader without context. Do not write one for
routine implementation choices.

- [0018: Call recipient persistence and durable idempotency](0018-call-recipient-persistence-and-idempotency.md)

- [0019: Tenant isolation write authorization](0019-tenant-isolation-write-authorization.md)

- [0020: Sensitive action audit](0020-sensitive-action-audit.md)

- [0021: Controlled support access](0021-controlled-support-access.md)

- [0022: Production test-account rollout](0022-production-test-account-rollout.md)
