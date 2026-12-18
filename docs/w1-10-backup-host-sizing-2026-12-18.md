# W1-10 backup host sizing

**Date:** 2026-12-18
**Status:** Provisional engineering sizing; no host has been provisioned and no
RTO/RPO target is inferred.

## Observed evidence

| Measurement                   | Evidence                                              | Interpretation                                                   |
| ----------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------- |
| PostgreSQL custom-format dump | 424,798 bytes; 411 archive entries; dump elapsed 1s   | Current logical backup is small; this is not a growth forecast.  |
| Restored database             | Approximately 12 MB at the 2026-12-08 drill           | Current near-empty data shape only; financial tables were empty. |
| Restore timing                | `pg_restore` 1s and total drill 6s                    | Drill timing only; no RTO exists in the authoritative workplan.  |
| Configuration archive         | Must be recorded from the selected encrypted manifest | No unrecorded size is invented here.                             |

The dump size is approximately `0.405 MiB`. The peak recovery working set has
to accommodate the database volume, downloaded ciphertext, decrypted dump,
downloaded encrypted configuration and decrypted configuration, in addition to
PostgreSQL metadata/WAL, the pinned container image and filesystem overhead.

## Recommended floor and allocation

These are conservative engineering floors for the independent recovery role,
not acceptance of a production capacity requirement:

| Resource                   |                     Hard floor |          Recommended OCI allocation | Reason                                                                                      |
| -------------------------- | -----------------------------: | ----------------------------------: | ------------------------------------------------------------------------------------------- |
| CPU                        |                    1 vCPU/OCPU |                              1 OCPU | The observed drill did not establish a multi-core need.                                     |
| RAM                        | 2 GiB available before restore |                               6 GiB | Leaves operating-system and container headroom while staying within the proposed A1 plan.   |
| Free disk at restore start |                         20 GiB | 20 GiB free on a 50 GiB boot volume | Covers current evidence by a wide margin and leaves room for image/WAL/future small growth. |
| Inodes                     |                   250,000 free |                        250,000 free | Prevents a small-file failure while staging and installing the reviewed checkout.           |

The signer does not restore a database, but the recommended symmetric OCI
allocation remains 1 OCPU/6 GiB so the owner has operational headroom without
introducing a paid resource. A smaller signer is a future cost decision, not
assumed by this work.

## Automated calculation

`infrastructure/backup/measure-host-capacity.sh` uses supplied sanitized
evidence:

```text
working_set =
  database_bytes
  + (2 * dump_bytes)
  + cipher_bytes
  + (2 * config_bytes)

required_free = max(4 * working_set, 20 GiB)
```

The factor four is a documented safety margin for restore staging, PostgreSQL
metadata/WAL, the pinned image and modest growth. The script additionally
requires one CPU, 2 GiB available memory and 250,000 free inodes. It reads
`df`, `free` and `nproc` only; it does not connect to production, R2 or a
provider and does not run a restore.

For the current evidence, before adding the not-yet-recorded configuration
archive, the measured working set is approximately 13 MB and the 20 GiB floor
dominates. The selected recovery host must still provide the actual manifest
configuration size and fresh capacity output before acceptance. A larger
production database or a different authoritative RTO/RPO requirement requires
recalculation; this document does not extrapolate either.

## Acceptance record

The owner/operator must retain only sanitized values:

- provider, region/compartment and host alias;
- architecture, CPU, RAM, disk and free-space/inode output;
- selected backup timestamp and dump/cipher/config/database sizes;
- capacity-script result;
- independent host-key fingerprint and custody reference.

Do not retain R2 credentials, AWS credential contents, age private keys,
database URLs or customer identifiers in the record.
