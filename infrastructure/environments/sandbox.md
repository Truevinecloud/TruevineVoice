# Sandbox environment contract

This is the non-secret inventory for the protected native MTN sandbox. The
complete owner procedure is
[`docs/runbooks/mtn-sandbox-provisioning.md`](../../docs/runbooks/mtn-sandbox-provisioning.md).

- Customer: `https://sandbox.voice.truevinecloud.online/`
- Callback: `https://sandbox.voice.truevinecloud.online/api/payments/mtn/callback`
- Restricted admin: `https://sandbox-admin.voice.truevinecloud.online/admin`
- VPS: `77.216.129.196`
- Root: `/var/www/TruevineVoice-sandbox`
- PostgreSQL: `truevine_voice_sandbox` / `truevine_sandbox`
- Redis: loopback `6380`, service `truevine-sandbox-redis`
- PM2: `truevine-sandbox-web`, `truevine-sandbox-admin`,
  `truevine-sandbox-api`, `truevine-sandbox-worker`
- Application ports: loopback `3010`, `3011`, `3012`

Secrets are supplied by the owner-approved secret manager at the VPS
materialization path documented in the runbook. No secret or organization UUID
is stored in this file.
