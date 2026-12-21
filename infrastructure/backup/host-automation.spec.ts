import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const backupDirectory = resolve(process.cwd(), 'infrastructure/backup');
const read = (name: string) => readFileSync(resolve(backupDirectory, name), 'utf8');

const provision = read('provision-host.sh');
const manifest = read('generate-host-manifest.sh');
const installRole = read('install-backup-role.sh');
const installClient = read('install-signer-ssh-client.sh');
const acceptance = read('accept-backup-host.sh');
const capacity = read('measure-host-capacity.sh');

describe('independent backup-host automation', () => {
  it('supports only the two approved CPU architectures and separate roles', () => {
    expect(provision).toContain('x86_64|aarch64');
    expect(acceptance).toContain('x86_64) ARCH=amd64');
    expect(acceptance).toContain('aarch64) ARCH=arm64');
    expect(provision).toContain('truevine-backup-signer');
    expect(provision).toContain('truevine-recovery');
    expect(provision).toContain('role_packages=(age docker.io postgresql-client-18)');
    expect(provision).toContain('approved AWS CLI v2');
  });

  it('requires explicit apply mode and owner-bound approvals before mutation', () => {
    for (const source of [provision, installRole, installClient]) {
      expect(source).toContain('--apply');
      expect(source).toContain('--approval-file');
      expect(source).toMatch(/approval\.action/);
      expect(source).toContain('expiresAt');
    }
    expect(provision).toContain('independentFromProduction');
    expect(provision).toContain('separateFromOtherBackupRole');
    expect(installRole).toContain('releaseSha');
    expect(installRole).toContain('credentialIncidentClosed');
    expect(installClient).toContain('productionHostIsNotSigner');
  });

  it('keeps the install-role option pattern valid for bash parsing', () => {
    expect(installRole).toContain(
      '--approval-file|--signer-config|--production-public-key|--source-cidr',
    );
    expect(installRole).not.toMatch(/--approval-file\|\r?\n/);
  });

  it('hardens SSH and the host firewall without widening inbound access', () => {
    expect(provision).toContain('PasswordAuthentication no');
    expect(provision).toContain('PermitRootLogin no');
    expect(provision).toContain('AllowTcpForwarding no');
    expect(provision).toContain('ufw default deny incoming');
    expect(provision).toContain('ufw allow from "$source" to any port 22');
    expect(provision).toContain('sysctl.d/99-truevine-backup-host.conf');
    expect(acceptance).toContain('firewall contains a broad SSH allow rule');
  });

  it('binds the signer to one forced, exact-object credential command', () => {
    expect(installRole).toContain('restrict,from=');
    expect(installRole).toContain(
      'command="/usr/bin/node /opt/truevine-backup/mint-r2-upload.mjs /etc/truevine/r2-signer.json"',
    );
    expect(installClient).toContain('StrictHostKeyChecking yes');
    expect(installClient).toContain('UserKnownHostsFile /etc/truevine/backup-signer-known_hosts');
    expect(acceptance).toContain('signer authorized key is not restricted to the mint command');
    expect(acceptance).toContain('connectivity=not-tested');
  });

  it('installs recovery material separately and leaves timers disabled', () => {
    expect(installRole).toContain('recovery.agekey');
    expect(installRole).toContain('recovery-aws.credentials');
    expect(installRole).toContain('BACKUP_KEYFILE=/etc/truevine/recovery.agekey');
    expect(installRole).toContain('AWS_PROFILE=truevine-recovery');
    expect(installRole).toContain('timers=not-enabled');
    expect(acceptance).toContain('truevine-backup-verify.service');
    expect(acceptance).toContain('truevine-backup-verify.timer');
  });

  it('keeps capacity evidence read-only and applies a documented safety margin', () => {
    expect(capacity).toContain('df -PB1');
    expect(capacity).toContain('free -b');
    expect(capacity).toContain('nproc');
    expect(capacity).toContain('20 * 1024 * 1024 * 1024');
    expect(capacity).toContain('working_set * 4');
    expect(capacity).toContain('not an RTO/RPO target');
  });

  it('generates role-specific manifests and never accepts secret values as arguments', () => {
    expect(manifest).toContain('mint-r2-upload.mjs');
    expect(manifest).toContain('restore-integrity.sql');
    expect(installRole).toContain('--signer-config');
    expect(installRole).toContain('--age-key');
    expect(installRole).toContain('--aws-credentials');
    expect(installRole).not.toContain('--secret-access-key');
    expect(installRole).not.toContain('--private-key-value');
    expect(installClient).toContain('No network connection is made');
  });
});
