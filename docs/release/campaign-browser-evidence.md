# Private Campaigns browser evidence

`campaign-browser-evidence.yml` runs the Campaigns browser regression against a
loopback-only synthetic portal. It never uses production credentials, contacts a
provider, places a call or creates a charge. It fails closed unless the GitHub
repository is private; a public repository is not an approved private evidence
store.

After an authorized repository privacy change, the workflow uploads a private
GitHub Actions artifact named `campaigns-browser-evidence-<release-sha>` with
90-day retention. GitHub repository artifact permissions control access only
after the privacy preflight passes; no public URL or paid object storage is
used. The current repository is public, so no Campaigns evidence artifact has
been published. Each approved artifact will contain:

- all dashboard, builder and detail screenshots at 320/390/768/1024/1440/1920px;
- rejection, readiness and launch-modal screenshots;
- `contact-sheet.html` and `contact-sheet.png`;
- `viewport-matrix.json`;
- `manifest.json` and `evidence-manifest.json`;
- `release-sha.txt` and `SHA256SUMS`;
- a tar archive and sidecar SHA-256 checksum.

The packaging step fails closed unless the browser manifest is synthetic and both
provider-call and charge counters are zero. The archive is evidence only; it is
not a release approval and does not activate Campaigns, tariffs, wallets or
providers.
