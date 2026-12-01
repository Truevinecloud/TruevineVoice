# W7-03 controlled live acceptance proposal

Owner authorization is pending. This record permits no provisioning or execution.

Use two dedicated synthetic organizations, W7-03 A and W7-03 B. Use separate named accounts W7-03 A Owner, Admin, Campaign Manager, Billing and Viewer, and W7-03 B Owner. Use separate platform test identities for Platform Owner, Operations Admin, Billing Admin, Support Admin, Technical Admin and Auditor, with no customer membership by default. Owner must confirm each identity, role combination and synthetic tenant ID before provisioning. Reuse approved fixtures when they meet these criteria. Platform grants require their existing authorized process.

Owner must name the W2-03 custodian and approve exact UTC expiry. Recommend one four-hour window with separate sessions, one per identity. Use signed W2-03 fixture records and keep credentials in custodian-controlled storage. The acceptance evidence records only fixture references, roles, expiry, timestamps, status, correlation and redacted audit evidence.

| Surface | Authorized read-only check | Expected denial |
|---|---|---|
| Customer Audio Library | List organization A test audio and perform an authenticated byte-range read on its synthetic asset. | A session requesting B's synthetic asset through A returns 404 and no audio bytes. Direct B organization access denies. Anonymous and revoked sessions return 401. |
| Customer campaign reporting | Open the authorized synthetic campaign report and approved CSV path. | A receives no B campaign detail, call records or export rows. Customer roles without reporting permissions are denied. |
| Admin Operations | Read health/metrics/history as authorized roles using approved routes. | Anonymous and customer credentials have no Admin session. Platform roles without operations read do not obtain metrics. |
| Browser boundaries | Check direct navigation, tenant switching and separate cookie contexts. End the approved sessions and verify the sign-in state. | Expired or revoked sessions cannot retrieve protected data. A platform-only fixture cannot use customer routes without membership. |
| Provider, billing and audited mutations | Use disposable hosted evidence for rotation, financial changes, emergency stop and audit write integrity. | Live provider configuration, wallet changes, campaign actions and credential rotation are outside this proposed read-only window. |

Record outcomes against the approved tenant pair only. Stop the procedure and preserve redacted evidence if any foreign data is returned. At expiry, retire the fixture batch through the existing signed W2-03 procedure. Revoke sessions and suspend or retire accounts only as explicitly authorized. Confirm fixture access fails after retirement. Retain the signed lifecycle and audit evidence. Production data deletion requires separate approval.
