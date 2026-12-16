# Environments

Reserved for per-environment non-secret deployment contracts and notes.

Production and the isolated MTN sandbox are deployed natively; local
development remains the repository Compose stack.

## Environment contract contents

One file per environment (`development`, `staging`, `production`, `sandbox`)
describing:

- Which infrastructure the environment runs against.
- How secrets reach the environment (secret manager, never a committed file).
- Which migrations have been applied and the rollback position.
- Who to contact when it breaks.

Environment variables are validated at start-up by each app. A missing or
malformed value must fail the boot, not degrade silently at runtime.
