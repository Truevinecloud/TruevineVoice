# ADR 0034: Fail-closed deployment capacity protection

- **Status:** Accepted for implementation
- **Date:** 2026-12-14

## Context

The production VPS has 4 vCPU, 8 GB RAM and approximately 96 GB usable disk.
Historical releases previously exhausted the filesystem, and npm installation
has previously caused memory pressure. The deployment builds an immutable
release on the VPS, so capacity must be protected before staging, installation,
build, migration and activation.

The deployment already has GitHub workflow concurrency and a server-side
`flock`. The previous workflow created and transferred `incoming` before the
deployment executor acquired that lock, allowing concurrent work to consume
staging capacity independently.

## Decision

Use the existing deployment lock for the complete source-deployment critical
section: capacity preflight, incoming-directory creation, archive extraction,
dependency installation, build, migration and activation.

Measure the actual filesystem containing the deployment root with Linux
`df -Pk` and `df -Pi`. Measure available resources with Linux `free -b`,
using `MemAvailable` rather than raw free memory. Emit a structured,
secret-free capacity report and fail closed when any hard threshold is not
met.

Initial defaults are:

- 10 GiB free disk reserve.
- 250,000 free inode reserve.
- 2 GiB available memory reserve.
- No mandatory swap reserve, while still measuring and reporting swap.
- 4 GiB dependency-install allowance.
- 2 GiB build allowance.
- 2 GiB temporary-work allowance.
- 250,000 dependency inode allowance.
- 100,000 build inode allowance.

Disk utilization warnings at 75%, 85% and 90% are informational and do not
replace the hard capacity calculation. Thresholds are configurable through the
private non-secret `deployment.json` capacity object, with `DEPLOY_*`
environment-variable overrides for supervised diagnostics.

Capacity failure must not delete files, modify the active release, alter PM2,
apply migrations or change the `current` symlink.

## Consequences

Deployments may be refused while the active application remains untouched,
which is safer than discovering ENOSPC during installation or build. The
initial inode and resource allowances are conservative defaults and must be
calibrated against read-only production measurements before final approval.
No paid service, kernel change, swap-file creation, reboot or automatic process
termination is introduced.
