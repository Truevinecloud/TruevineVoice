# ADR 0042: durable campaign activation request identity

- **Status:** Accepted for implementation; production migration remains subject
  to the protected migration review gates.
- **Date:** 2026-12-20

## Context

Campaign activation creates a durable execution and an asynchronous queue job.
The HTTP boundary already required an `Idempotency-Key`, but the activation
service discarded it. A retry after a queue failure could therefore not prove
that it was the original request, and concurrent requests could return
different outcomes even though the database permits only one execution per
campaign.

## Decision

Store the organization-scoped request key on `CampaignExecution` and enforce a
unique `(organization_id, idempotency_key)` index. Existing executions retain a
nullable key because their original header was not persisted; they can only be
replayed and cannot authorize a new execution.

The campaign remains the business execution identity in this MVP, so a different
key for an already activated campaign is refused. A retry with the original key
re-enqueues the same BullMQ `jobId` only while the execution is still enqueued;
in-flight and completed executions return the existing result without creating
duplicate work. BullMQ's job identity makes the recovery enqueue safe to repeat.
Pricing, consent, suppression, wallet, cap, provider and emergency-stop checks
remain authoritative on every new activation and at worker dispatch.

## Migration safety

The migration is additive and nullable. It does not backfill or alter
historical financial or call data. The unique index permits multiple historical
NULL values while preventing duplicate non-null keys inside a tenant.
