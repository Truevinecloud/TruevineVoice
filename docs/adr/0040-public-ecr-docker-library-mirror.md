# ADR 0040: Use the public ECR Docker Official Images mirror

- Status: Accepted for CI recovery
- Date: 2026-12-17

## Context

Docker Hub's token endpoint repeatedly returned HTTP 429 responses while
pulling the disposable `postgres:18-alpine` and `redis:8-alpine` images. The
failures occurred before application setup, migrations or tests in the hosted
CI jobs, and controlled reruns reproduced the failure across independent
workflows.

## Decision

Use Amazon ECR Public's Docker Official Images namespace:

- `public.ecr.aws/docker/library/postgres:18-alpine`
- `public.ecr.aws/docker/library/redis:8-alpine`

The image tags, versions, health checks, disposable-container boundaries and
required CI gates remain unchanged. The reference is updated consistently in
GitHub Actions services, the local Compose stack and disposable infrastructure
rehearsal/backup scripts. ECR Public requires no repository secret or paid
service for these public images.

## Consequences

- Hosted CI no longer depends on Docker Hub token availability for these two
  images.
- The images remain disposable test infrastructure and never contain
  production data.
- The mirror is a registry-source change, not a test bypass or a reduction in
  security coverage. Future changes to image tags require the same review as
  any runtime-image change.
