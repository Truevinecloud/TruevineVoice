# W1-10 infrastructure discovery

Status: **Repository and protected-access discovery complete; host activation
remains approval-gated.**

## Protected production access

The protected GitHub configuration contains the existing production SSH
secret names:

- `VPS_SSH_HOST`
- `VPS_SSH_USER`
- `VPS_SSH_KEY`
- `VPS_SSH_KNOWN_HOSTS`

The reviewed workflow pins `VPS_SSH_HOST` to the production VPS
`77.216.129.196`, requires a non-root user, and enforces a pinned
`known_hosts` entry with strict host-key checking. Secret values were not read,
printed, copied or changed. Existing local SSH key material was inspected only
by filename and public-key fingerprint; private-key contents were not read.

## Independent-host finding

No approved signer-host address, signer account, signer host-key record or
signer configuration is present in the repository or protected GitHub
configuration. The production VPS is the only discovered protected host and
must not be silently designated as the independent signer.

No dedicated recovery-host address, recovery account, recovery host-key record
or recovery credential configuration was found. The production VPS must not be
used as the W6-03 independent recovery host.

The existing architecture therefore remains correct and unfulfilled:

1. nominate an independently administered Linux signer host;
2. nominate a separate recovery host outside the production VPS failure domain;
3. record sanitized host-key references and non-secret runtime/capacity
   evidence; and
4. keep signer, recovery-reader, retention-deletion and production SSH
   credentials separate.

No paid infrastructure was purchased or provisioned by this discovery.

## Exact next owner action

Provide one sanitized infrastructure decision naming the already-approved
signer host and separate recovery host (or explicitly approve provisioning
existing non-production infrastructure), together with:

- host aliases and OS/runtime versions;
- pinned host-key fingerprints;
- signer/recovery account names;
- recovery-host capacity evidence; and
- confirmation that the screenshot-exposed R2 token and S3 credentials were
  revoked.

Do not provide private keys, tokens, passwords, S3 secrets or connection
strings. This action is required before replacement credentials, signer
installation, production backup upload or isolated recovery can be executed.
