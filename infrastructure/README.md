# Infrastructure

Support material for the environments Truevine Voice runs in.

## Layout

```
infrastructure/
  docker/          # Local development containers (see docker/README.md)
  environments/    # Per-environment non-secret deployment contracts
  scripts/         # Operational and protected deployment helpers
```

## Current state

Production runs natively on the existing Ubuntu VPS with PostgreSQL, Redis, PM2
and Nginx; see `docs/runbooks/production-deployment.md`. The repository-root
`docker-compose.yml` remains **local development only**.

The protected `sandbox` GitHub Environment provisions the separate native MTN
sandbox described in `docs/runbooks/mtn-sandbox-provisioning.md`. It uses its
own database, Redis service, PM2 names, loopback ports and Nginx host. No
production credentials or tenant data are copied.

Application processes run on the host during development rather than inside
containers, so that hot reload, breakpoints and test output behave normally.

## Deliberately deferred

- Container images for `apps/web`, `apps/api` and `apps/worker`.
- Kubernetes or any other orchestrator manifests.
- Terraform or other infrastructure-as-code.
- A repository-managed secrets-management integration. Deployments consume
  owner-approved secret-manager materializations and never commit secret
  values.

Adding manifests for an orchestrator that is not in use would be speculative.
