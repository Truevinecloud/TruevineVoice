# W1-10 R2 credential incident gate

Status: **Replacement credentials blocked pending revocation confirmation.**

An earlier Cloudflare R2 API token and S3 credentials appeared in a
screenshot. Treat those credentials as compromised. Their values are not
recorded here, in Git, in GitHub issues, or in operational evidence.

Before creating any replacement Account API token:

1. The owner or Cloudflare administrator revokes the exposed token and any
   associated S3 access key.
2. The revocation result is confirmed through the approved Cloudflare
   administration path and recorded only as a timestamp/reference, never as a
   credential value.
3. The replacement token is created as a new bucket-scoped Object Read & Write
   token for `truevinevoice-prod-backups`, with no admin or other-bucket scope.
4. The replacement secret is entered directly on the approved signer host
   through its protected file mechanism. It is never pasted into chat, shell
   arguments, GitHub, screenshots or logs.

No replacement credential has been generated or used by this repository work.
