import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string): string => readFileSync(resolve(here, name), 'utf8');

describe('W1-10 activation preparation', () => {
  it('ships the exact approved two-day R2 lock policy without credentials', () => {
    const policy = JSON.parse(read('r2-lock-rules.json')) as {
      rules: Array<{
        id: string;
        enabled: boolean;
        prefix: string;
        condition: { type: string; maxAgeSeconds: number };
      }>;
    };

    expect(policy.rules).toEqual([
      {
        id: 'postgres-upload-window',
        enabled: true,
        prefix: 'prod/postgres/',
        condition: { type: 'Age', maxAgeSeconds: 172800 },
      },
      {
        id: 'config-upload-window',
        enabled: true,
        prefix: 'prod/config/',
        condition: { type: 'Age', maxAgeSeconds: 172800 },
      },
    ]);
    expect(read('r2-lock-rules.json')).not.toMatch(/secret|token|key/i);
  });

  it('keeps signer values as placeholders and pins exact scoped prefixes', () => {
    const signer = read('r2-signer.json.example');
    const mint = read('mint-r2-upload.mjs');
    expect(signer).toContain('"accessKeyId"');
    expect(signer).toContain('"secretAccessKey"');
    expect(signer).toContain('"bucket": "truevinevoice-prod-backups"');
    expect(signer).toContain(
      '"endpoint": "https://12c61e809c4756b387f2639f0e84fbcf.r2.cloudflarestorage.com"',
    );
    expect(signer).toContain('"keyPrefix": "prod/postgres"');
    expect(signer).toContain('"configPrefix": "prod/config"');
    expect(signer).toContain('<dedicated-r2-parent-read-write-secret>');
    expect(signer).not.toMatch(/AKIA[0-9A-Z]{16}/);
    expect(mint).toContain("const APPROVED_BUCKET = 'truevinevoice-prod-backups';");
    expect(mint).toContain("const APPROVED_KEY_PREFIX = 'prod/postgres';");
    expect(mint).toContain("const APPROVED_CONFIG_PREFIX = 'prod/config';");
  });

  it('defines the signer parent and temporary credential least-privilege contract', () => {
    const policy = JSON.parse(read('r2-signer-policy.json')) as {
      bucket: string;
      parentToken: {
        cloudflarePermission: string;
        resourceScope: string;
        otherBuckets: boolean;
        adminReadWrite: boolean;
        adminReadOnly: boolean;
        catalogAccess: boolean;
        storedOn: string;
      };
      temporaryCredential: {
        ttlSeconds: number;
        actions: string[];
        paths: { prefixPaths: string[]; objectPaths: string[] };
        deniedActions: string[];
      };
    };

    expect(policy.bucket).toBe('truevinevoice-prod-backups');
    expect(policy.parentToken).toEqual({
      cloudflarePermission: 'Object Read & Write',
      resourceScope: 'this bucket only',
      otherBuckets: false,
      adminReadWrite: false,
      adminReadOnly: false,
      catalogAccess: false,
      storedOn: 'independently administered signer host only',
    });
    expect(policy.temporaryCredential).toEqual({
      ttlSeconds: 3600,
      actions: ['PutObject', 'GetObject'],
      paths: {
        prefixPaths: [],
        objectPaths: [
          'prod/postgres/{timestamp}.dump.age',
          'prod/postgres/{timestamp}.manifest.json.age',
          'prod/config/config-{timestamp}.tar.gz.age',
        ],
      },
      deniedActions: [
        'DeleteObject',
        'DeleteObjects',
        'ListObjectsV2',
        'ListBuckets',
        'CreateBucket',
        'DeleteBucket',
        'PutBucketPolicy',
        'PutBucketLifecycleConfiguration',
        'PutBucketLock',
      ],
    });
    expect(read('r2-signer-policy.json')).not.toMatch(
      /secretAccessKey|AGE-SECRET-KEY-1|Bearer\s+[A-Za-z0-9._-]+/i,
    );
  });

  it('defines a non-secret freshness alert contract', () => {
    const alert = JSON.parse(read('backup-alert-contract.json')) as {
      service: string;
      freshnessThresholdHours: number;
      syntheticTestLabel: string;
      delivery: { route: string; acknowledgementRequired: boolean };
    };

    expect(alert.service).toBe('truevine-backup-freshness');
    expect(alert.freshnessThresholdHours).toBe(30);
    expect(alert.syntheticTestLabel).toBe('truevine-backup-freshness-synthetic');
    expect(alert.delivery).toEqual({
      route: '<owner-approved-alert-route>',
      acknowledgementRequired: true,
    });
    expect(read('backup-alert-contract.json')).not.toMatch(/postgres(ql)?:\/\/|AGE-SECRET-KEY-1/i);
  });

  it('prepares all eight independently installed backup artifacts', () => {
    const manifest = read('generate-install-manifest.sh');
    for (const path of [
      'backup.sh',
      'monitor-backup.sh',
      'request-r2-upload.sh',
      'lib/common.sh',
      'truevine-backup.service',
      'truevine-backup.timer',
      'truevine-backup-freshness.service',
      'truevine-backup-freshness.timer',
    ]) {
      expect(manifest).toContain(path);
    }
    expect(manifest).toContain('sha256sum');
    expect(manifest).toContain('mv -f');
  });

  it('keeps PostgreSQL preflight read-only and fail-closed', () => {
    const preflight = read('postgres-preflight.sh');
    expect(preflight).toContain("current_setting('server_version_num') = '180007'");
    expect(preflight).toContain('has_table_privilege');
    expect(preflight).toContain('--schema-only');
    expect(preflight).not.toMatch(
      /\b(CREATE\s+ROLE|ALTER\s+ROLE|DROP\s+\w+|DELETE\s+FROM|UPDATE\s+\w+)/,
    );
    expect(preflight).not.toContain('pg_restore');
  });
});
