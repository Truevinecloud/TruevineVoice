# Incident response runbook

## Purpose

Coordinate detection, triage, containment, recovery and evidence capture for production incidents.

## Procedure

1. Confirm impact using `/health`, observability metrics and PM2 logs.
2. Classify severity and assign an owner.
3. Contain the issue using documented controls; do not bypass deployment or security gates.
4. Recover using the relevant runbook, including rollback only with authorization.
5. Capture timeline, root cause, corrective action and follow-up.
6. Update the release gate if the incident changes readiness evidence.

## Evidence to record

- Incident reference, severity, timeline, affected components, actions taken, verification and follow-up owner.
