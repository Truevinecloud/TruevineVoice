# W7-01 Pilot Organization Onboarding Documentation

## Assignment Scope

| Field | Value |
|-------|-------|
| Task | W7-01 |
| Week | 7 |
| Category | Pilot |
| Assignment | Onboard 3–5 organizations |
| Scope | Controlled real users, support log, consent, resource monitoring |
| Responsibility | Product/QA |
| Dependency | W6 (W6-01 through W6-04) |
| Priority | P0 |
| Status | In Progress |
| Acceptance | Pilots complete real campaigns |
| Environment | Live |
| Specification | Section 33 (unavailable — see §5) |

This directory contains the operational documentation for controlled onboarding of 3–5 pilot organizations using existing Truevine Voice platform capabilities. No application code changes are included.

## Authoritative Workplan Reference

- Workplan row: W7-01 (Week 7, Pilot, Priority P0)
- Dependency chain: W6-01 → W6-02 → W6-03 → W6-04 → W7-01
- AGENTS.md §15: Definition of Done requirements

## Documentation Index

| File | Purpose |
|------|---------|
| `pilot-readiness-assessment.md` | Verified capabilities, dependency status, gaps, blockers |
| `pilot-onboarding-runbook.md` | Operational procedure for onboarding pilot organizations |
| `pilot-consent-checklist.md` | Organization and recipient consent verification |
| `pilot-support-log-template.md` | Operational support register template |
| `pilot-monitoring-checklist.md` | Resource monitoring checklist with baselines and thresholds |
| `pilot-campaign-execution-checklist.md` | Mandatory preflight and post-campaign verification |
| `pilot-acceptance-register.md` | Structured register for up to five pilot organizations |
| `pilot-training-guide.md` | Practical guide for pilot organization administrators |
| `pilot-manual-acceptance-test-plan.md` | Manual testing plan for production acceptance |

## Implementation Status

- Documentation creation: **In Progress**
- Application code changes: **None authorized**
- Database schema changes: **None authorized**
- New API endpoints: **None authorized**
- Production deployment: **Not authorized**

## Dependencies

| Dependency | Requirement | Status |
|------------|-------------|--------|
| W6-01 | Operational safety and emergency controls | **Unverified** — implementation exists in main, acceptance pending |
| W6-02 | Resource collection and monitoring | **Unverified** — implementation in main; staged changes in `fix/w6-02-observability-acceptance`; not deployed; no baselines |
| W6-03 | Backup restore drill | **Unverified** — scripts exist in main; CI workflow exists; no measured restore time or wallet/campaign integrity evidence |
| W6-04 | Resource collection and monitoring | **Unverified** — independent assignment with separate acceptance requirements; not subsumed by W6-02 |
| Section 33 | Authoritative specification | **Missing** — not found in repository |
| Email transport | Production invitation delivery | **Unconfigured** — no provider configured |
| Africa's Talking | Production voice provider | **Unconfigured** — credentials not activated |
| CI test failures | `@testing-library/dom` missing | **Blocked** — admin app unit tests fail |

## Known Limitations

1. **No Section 33 specification** — compliance cannot be verified against unavailable specification
2. **Week 6 acceptance unverified** — implementation ≠ staged changes ≠ CI verification ≠ production deployment ≠ operational acceptance
3. **No production email provider** — pilot invitations cannot be delivered without configuration
4. **No production voice provider** — real campaigns cannot execute without Africa's Talking activation
5. **Admin app test failure** — `@testing-library/dom` dependency missing (pre-existing)
6. **Documentation-only scope** — no code, schema, or infrastructure changes authorized
7. **W6-04 independent** — W6-04 is a separate assignment with its own acceptance requirements; not subsumed by W6-02

## Acceptance Requirements (per AGENTS.md §15)

W7-01 may only be recommended for completion when:

- [ ] Section 33 requirements verified (pending specification)
- [ ] Week 6 dependencies accepted (currently unverified)
- [ ] Documentation reviewed and tested
- [ ] Approved changes deployed through CI/CD (documentation only)
- [ ] 3–5 real organizations onboarded
- [ ] Required consent evidence recorded
- [ ] Pilot support logging operational
- [ ] Resource monitoring operational
- [ ] Pilot organizations complete real campaigns
- [ ] Campaign results and financial records reconciled
- [ ] Critical safety, security, and operational issues resolved
- [ ] Manual acceptance evidence available
- [ ] Project owner approves final acceptance

## Responsible Roles

| Role | Responsibility |
|------|----------------|
| Product/QA | Overall pilot coordination, acceptance |
| Platform Owner | Email/provider configuration, production authorization |
| Operations Admin | Emergency stop, monitoring, support escalation |
| Pilot Org Administrator | Organization onboarding, user management, campaign execution |
| Support | Incident response, support log maintenance |

## Operational Authorization Boundaries

This documentation authorizes **preparation only**. The following require separate explicit authorization:

- Configuring production email transport
- Activating Africa's Talking credentials
- Creating production organizations
- Inviting real pilot users
- Uploading real recipient data
- Enabling production dispatch
- Placing real calls
- Executing billable transactions
- Modifying production wallet balances
- Restarting services
- Deploying application changes