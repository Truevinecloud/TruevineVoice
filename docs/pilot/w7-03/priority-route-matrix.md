# W7-03 priority route and role evidence

This is the priority route matrix. The full registered route-by-role acceptance matrix is outstanding. Existing runtime guard tests and proxy allowlist tests are authoritative engineering inputs. Role grants below describe implemented behavior and await formal policy approval.

| Method and route | Authentication and authorization | Scope and applicable roles | Expected outcome and evidence |
|---|---|---|---|
| GET /organizations/:organizationId/audio-assets/:assetId/content | Session, organization membership, accepted terms, audio:read | OWNER, ADMIN, CAMPAIGN_MANAGER, VIEWER in the requested tenant | Scoped asset returns bytes or a range. Anonymous/revoked returns 401, nonmember 403, foreign nested asset 404. PR #184 adds explicit byte-range denial coverage. Customer proxy tests already verify range forwarding. |
| GET /organizations/:organizationId/analytics/summary, /campaigns, /calls | Session, membership, terms, reporting:read | OWNER, ADMIN, CAMPAIGN_MANAGER, VIEWER in the requested tenant | Same-tenant data only. PR #184 checks summary denial. Full listing roles remain to map. |
| GET /organizations/:organizationId/analytics/campaigns/:campaignId and /calls suffix | Session, membership, terms, reporting:read | Same as above | Same-tenant result or foreign nested ID 404. PR #184 exercises both routes. The customer proxy explicitly forwards them. |
| GET /organizations/:organizationId/analytics/calls.csv | Session, membership, terms, reporting:read | Same as above | Authorized export, no foreign data, anonymous 401, nonmember 403. PR #184 checks the API route. The customer proxy does not allow this path on the reviewed commit. |
| GET /platform/operations/metrics and GET /metrics | Session, platform:operations:read | PLATFORM_OWNER, OPERATIONS_ADMIN, AUDITOR | Authorized metrics, anonymous 401, other roles denied. Existing Admin proxy tests cover forwarding /platform/operations/metrics. Customer proxy does not allow either. Explicit metrics role evidence remains to map. |
| Historical resource route | No registered handler found | W6-04 shared dependency | ObservabilityService.getResourceHistory exists. No separate HTTP registration or Admin proxy route was found. Confirm intended API contract with its owner before acceptance. |
| PUT /platform/voice-providers/:environment/rotation | Session, platform:technical:write, CSRF | PLATFORM_OWNER | Other roles denied. Existing service tests cover synthetic rotation, redacted audit and verification invalidation. Admin proxy covers forwarding. End-to-end rotation-specific guard and no-effect verification remains outstanding. |
| PUT /platform/payments/providers/:provider/environments/:environment | Session, platform:payments:configure, CSRF | PLATFORM_OWNER | Existing payment-provider HTTP tests cover synthetic credential configuration and redaction. Delegated live credential handling is outside W7-03. |

Admin and customer proxies maintain separate allowlists. Continue using the current route-guard tests to identify accepted-terms, session, platform, tenant and CSRF checks. Complete browser acceptance against both origins with separate synthetic sessions.

The adjacent inventories enumerate controller route declarations from the TypeScript source and method/path allowlist entries from the two portal proxies. Check module registration and guard aliases before treating an individual row as a live runtime assertion. Built-in role grants are derived from the catalog. Custom grants, support sessions and operation-specific checks still apply.
