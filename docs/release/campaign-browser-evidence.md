# Private Campaigns browser evidence

`campaign-browser-evidence.yml` runs the Campaigns browser regression against a
loopback-only synthetic portal. It never uses production credentials, contacts a
provider, places a call or creates a charge. Because the repository is public,
the workflow encrypts the complete evidence archive with age before upload.

The owner must generate an age identity offline and keep the private key under
owner-controlled custody. Configure only the corresponding public recipient as
the GitHub Actions secret `CAMPAIGN_EVIDENCE_AGE_RECIPIENT`. Never configure the
private identity, a password or a decrypted archive in GitHub. The workflow
fails closed when that recipient is absent.

Owner setup sequence:

1. On an owner-controlled offline machine, run `umask 077`, then
   `age-keygen -o campaign-evidence.agekey` and
   `age-keygen -y campaign-evidence.agekey > campaign-evidence.recipient`.
2. Keep `campaign-evidence.agekey` offline under the owner’s approved encrypted
   custody. Inspect only the recipient file; it must begin with `age1`. Never
   commit, paste or upload the identity file.
3. In the repository’s GitHub Actions secrets, create
   `CAMPAIGN_EVIDENCE_AGE_RECIPIENT` from the one-line recipient file. Do not
   place the private identity in any GitHub secret.
4. After the workflow runs, download the encrypted artifact and verify it
   locally with
   `npm run verify:campaign-evidence -- <archive.age> <identity.agekey> <archive.age.sha256>`.

The workflow uploads a GitHub Actions artifact with 90-day retention named
`campaigns-browser-evidence-<release-sha>` containing only:

- `campaign-evidence-<release-sha>.tar.gz.age`;
- its SHA-256 sidecar.

The encrypted archive itself contains:

- all dashboard, builder and detail screenshots at 320/390/768/1024/1440/1920px;
- rejection, readiness and launch-modal screenshots;
- `contact-sheet.html` and `contact-sheet.png`;
- `viewport-matrix.json`;
- `manifest.json` and `evidence-manifest.json`;
- `release-sha.txt` and `SHA256SUMS`;

The packaging step fails closed unless the browser manifest is synthetic and
both provider-call and charge counters are zero. Before upload, the plaintext
screenshots, manifests and tar archive are removed from the workspace. Verify
the downloaded archive with
`infrastructure/scripts/verify-campaign-evidence-encryption.sh`; it decrypts
with the owner-held identity in private temporary storage and checks the
encrypted archive SHA-256, the internal `SHA256SUMS`, synthetic flag, release
SHA and zero provider/charge counters. It rejects archives containing key or
ciphertext files.

The archive is evidence only; it is not a release approval and does not
activate Campaigns, tariffs, wallets or providers.

## CI/CD dependency boundary

Evidence publication is deliberately independent of mandatory CI and deployment
gates. Normal CI, lint, typecheck, build, unit, integration and browser jobs do
not read `CAMPAIGN_EVIDENCE_AGE_RECIPIENT` and do not require the owner’s
computer, offline identity or private key. If the recipient is absent or
invalid, the synthetic Campaigns browser regression still runs, but the
publication phase fails before upload; it never falls back to plaintext
screenshots.

The protected deployment workflow requires only the successful exact-SHA CI
jobs `Lint, typecheck and Prisma validation`, `Unit tests`, `End-to-end tests`
and `Production build`, followed by independent migration-review provenance,
the production backup/recovery gates enforced by the release process and the
protected `production` environment approval. It does not invoke or wait for
`campaign-browser-evidence.yml`, decrypt evidence or require
`CAMPAIGN_EVIDENCE_AGE_RECIPIENT`.
