# W1-10 independent-host options

**Date:** 2026-12-18
**Status:** **In Progress — Blocked.** Investigation and plan-first
preparation are complete; no host was provisioned or designated.

W1-10 needs two operational roles outside the production Contabo VPS:

1. an independently administered Linux signer holding the parent R2 signing
   credential; and
2. a separate Linux recovery host with read-only recovery access and enough
   capacity for the isolated PostgreSQL restore.

The signer and recovery host must not share the production host, production
credentials, age identity, or application/provider services. The recovery
database runs with no network. The signer and recovery host need separate
Unix accounts, SSH keys, host keys and custody records.

## Discovery result

The repository and protected GitHub configuration expose only the existing
production SSH configuration:

- `VPS_SSH_HOST`
- `VPS_SSH_USER`
- `VPS_SSH_KEY`
- `VPS_SSH_KNOWN_HOSTS`

The reviewed workflow pins that host to `77.216.129.196`. No independent
signer or recovery host, host key, account or SSH secret was found. The
production VPS is therefore not an eligible substitute. No private key or
secret was read or copied.

## Option comparison

| Option                                                        | Monthly cost                                                                           | Security/availability limitations                                                                                                                                                                                                                                                                                           | Production independence                                                                             | SSH/access                                                                                                                                                                               | Architecture result                                                                                                                           |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing spare physical Linux computer, if already available  | `$0` new infrastructure; electricity, ISP and replacement risk are unquantified        | Owner maintains patching, disk health, power, firewall and physical access. Home NAT, dynamic IP, power loss and ISP outage need a controlled access design. A single computer cannot host both roles.                                                                                                                      | Strong if located on a separate site/network and not powered by the production VPS                  | Key-only SSH through a pinned address, IPv6, or an owner-approved private tunnel; no passwords                                                                                           | **Compliant only if two separate computers or one computer plus an independent second host are available and capacity/uptime are evidenced.** |
| Oracle Cloud Always Free: two `VM.Standard.A1.Flex` Linux VMs | `$0/month` within the documented Always Free limits; no paid upgrade permitted         | Home-region capacity is not guaranteed; Oracle documents out-of-host-capacity errors and possible reclamation of idle instances. No paid SLA/support is assumed. Account signup normally requires phone and card verification. Public-IP/network pricing and reachability must be confirmed in the console before creation. | Separate provider and failure domain from the Contabo VPS, but correlated to one OCI tenancy/region | Separate SSH keys; use private subnets plus OCI Bastion for operator access where possible. Production-to-signer reachability must be verified without creating a paid network resource. | **Recommended lowest-cost reproducible cloud design, conditional on capacity and a confirmed no-cost production-to-signer path.**             |
| Google Cloud Compute Engine Always Free                       | `$0/month` only within limits; a billing account is required and overage can be billed | One non-preemptible `e2-micro` allowance in selected US regions, 30 GB standard disk and 1 GB North America egress. One VM does not provide both independent roles. Free Trial resources stop and may be deleted when the trial closes unless upgraded.                                                                     | Independent provider from production                                                                | Standard SSH or IAP; requires billing-account and region eligibility checks                                                                                                              | **Not compliant alone for two hosts.** Could be a component only with a separate approved host and explicit billing guardrails.               |
| GitHub-hosted Actions runner                                  | No separate host fee in the current workflow                                           | Ephemeral, provider-managed and discarded after the job; no stable host identity, durable custody, operator-controlled patching or recovery capacity. GitHub documents the runners as workflow VMs, not persistent infrastructure.                                                                                          | Not a durable recovery domain                                                                       | No supported inbound SSH host for this purpose                                                                                                                                           | **Rejected.** CI evidence is valid for tests, not for signer or recovery custody.                                                             |
| Existing production Contabo VPS                               | Already incurred production cost                                                       | Same host and failure domain as the source database; a host failure can destroy both source and recovery.                                                                                                                                                                                                                   | None                                                                                                | Existing protected SSH only                                                                                                                                                              | **Rejected by the governing architecture.**                                                                                                   |
| Shared free PaaS/serverless service                           | Usually `$0` only within changing quotas                                               | No durable root-managed Linux host, restricted SSH, sleeping instances, insufficient persistent disk or unsuitable network controls                                                                                                                                                                                         | Provider-dependent and not controllable enough for key custody                                      | No acceptable forced-command SSH boundary                                                                                                                                                | **Rejected.** No free PaaS option investigated provides the required host contract.                                                           |

## Recommendation

Use two OCI Always Free A1 instances if the owner already has an eligible OCI
tenancy and the console confirms that both instances, storage and the required
network path are Always Free. Allocate one OCPU and 6 GB RAM to each:

- `truevine-backup-signer`: no application services; parent R2 credential only
  in `/etc/truevine/r2-signer.json`, mode `0600`;
- `truevine-backup-recovery`: recovery-only account and age identity; no
  production application, worker, provider or database credentials.

Keep the instances in separate compartments if the tenancy policy permits it,
use separate SSH key pairs, restrict security rules to the minimum source
addresses, disable password/root SSH, enable unattended security updates with
reviewed reboot handling, and record host-key fingerprints after creation.
Do not add an OCI public IP, NAT gateway, load balancer, reserved address or
other potentially billable resource unless the console explicitly shows it is
Always Free and the owner approves it. Prefer a private-subnet/Bastion
operator path. The production-to-signer SSH path is a separate acceptance
gate; do not silently route it through the production VPS or claim compliance
until it is tested.

If the owner already has two suitable spare physical computers on separate
networks, those are lower marginal cost and can be preferred over OCI. A
single spare computer is not enough for both roles.

## Owner provisioning handoff

The owner must perform account authentication and approve the selected
infrastructure. Do not send credentials, private keys, payment details or
screenshots through chat.

### OCI dashboard links

- [OCI Console](https://cloud.oracle.com/)
- [OCI sign-up / Free Tier](https://signup.cloud.oracle.com/)
- [Always Free resource limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [Compute instances](https://cloud.oracle.com/compute/instances)
- [VCNs and subnets](https://cloud.oracle.com/networking/vcns)
- [Tenancy limits and usage](https://cloud.oracle.com/limits)
- [OCI Bastion](https://cloud.oracle.com/bastion/bastions)

On an already approved OCI tenancy:

1. Select the tenancy's home region and confirm two A1 instances have
   Always-Free capacity. Do not click **Upgrade** or create a paid account.
2. Create a dedicated compartment (if permitted), a VCN/private subnet and
   the minimum route/security rules. Do not expose PostgreSQL or Redis.
3. Create two Ubuntu or Oracle Linux A1 instances at `1 OCPU / 6 GB` each,
   with boot volumes within the 200 GB Always Free total. Do not add a paid
   network service.
4. Use different owner-controlled SSH key pairs for signer and recovery.
   Enter only the public keys in the instance launch forms. Keep private keys
   in the approved owner custody path.
5. On each new host, record the OS version, instance/compartment identifiers,
   capacity and the SSH host-key fingerprint from a trusted operator path.
   Confirm that signer SSH is reachable from production without weakening the
   production boundary, and that recovery SSH is available only to approved
   operators/Bastion.
6. Send only a sanitized approval record containing the chosen provider,
   host aliases created by the owner, OS/runtime versions, host-key
   fingerprints, account names, capacity/free-space evidence, and the
   confirmed monthly-cost guardrail. Do not send private keys, tokens,
   passwords or connection strings.

After that record exists, the reviewed activation runbook can be executed:

- [production backup activation](runbooks/production-backup-activation.md)
- [R2 credential incident gate](w1-10-r2-credential-incident.md)
- [isolated restore drill](w6-03-restore-drill.md)

Replacement R2 credentials remain blocked until the credential revocation,
bucket-lock readback, signer-readiness, custody and host-connectivity gates
are all closed.

## Sources and evidence

- [OCI Free Tier](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm)
- [OCI Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [OCI SSH access](https://docs.oracle.com/en-us/iaas/Content/Compute/Tasks/accessinginstance.htm)
- [OCI Bastion](https://docs.oracle.com/en-us/iaas/Content/Bastion/Concepts/bastionoverview.htm)
- [Google Cloud Free Tier](https://cloud.google.com/free/docs/free-cloud-features)
- [GitHub-hosted runners](https://docs.github.com/en/actions/concepts/runners/github-hosted-runners)
- [GitHub self-hosted runners](https://docs.github.com/en/actions/concepts/runners/self-hosted-runners)

No infrastructure was purchased, provisioned, authenticated or modified by
this investigation.
