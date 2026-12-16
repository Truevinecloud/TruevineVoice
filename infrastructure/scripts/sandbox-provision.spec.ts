import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  SANDBOX_PLAN,
  parseArguments,
  parseSecrets,
  readSandboxApproval,
  renderSandboxEnvironment,
  validateSandboxPlan,
} from './sandbox-provision.mjs';

const RELEASE = 'a'.repeat(40);
const KEY = Buffer.alloc(32, 7).toString('base64');
const SECRET = [
  'SANDBOX_DATABASE_PASSWORD=db-password',
  'SANDBOX_REDIS_PASSWORD=redis-password-1234',
  `PAYMENT_CREDENTIAL_ENCRYPTION_KEY=${KEY}`,
].join('\n');

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('native sandbox provisioning plan', () => {
  it('pins sandbox identities away from production', () => {
    expect(validateSandboxPlan()).toBe(SANDBOX_PLAN);
    expect(SANDBOX_PLAN.root).not.toBe('/var/www/TruevineVoice');
    expect(SANDBOX_PLAN.processNames.every((name) => name.startsWith('truevine-sandbox-'))).toBe(
      true,
    );
  });

  it('rejects production paths and ports', () => {
    expect(() => validateSandboxPlan({ ...SANDBOX_PLAN, root: '/var/www/TruevineVoice' })).toThrow(
      /sandbox root/i,
    );
    expect(() =>
      validateSandboxPlan({ ...SANDBOX_PLAN, root: '/var/www/TruevineVoice-sandbox-old' }),
    ).toThrow(/sandbox root/i);
    expect(() => validateSandboxPlan({ ...SANDBOX_PLAN, apiPort: 3001 })).toThrow(/sandbox ports/i);
  });

  it('parses only explicit operational modes', () => {
    expect(
      parseArguments([
        '--apply',
        '--confirm-sandbox',
        '--operation-id',
        '00000000-0000-4000-8000-000000000001',
        '--release-sha',
        RELEASE,
      ]),
    ).toMatchObject({
      mode: 'apply',
      confirmSandbox: true,
      operationId: '00000000-0000-4000-8000-000000000001',
      releaseSha: RELEASE,
    });
    expect(() => parseArguments(['--apply', '--dry-run'])).toThrow(/exactly one/i);
  });

  it('requires the secret-manager materialization without echoing values', () => {
    expect(parseSecrets(SECRET)).toMatchObject({
      SANDBOX_DATABASE_PASSWORD: 'db-password',
      SANDBOX_REDIS_PASSWORD: 'redis-password-1234',
    });
    expect(() => parseSecrets('SANDBOX_DATABASE_PASSWORD=x')).toThrow(/missing.*REDIS/i);
    expect(() =>
      parseSecrets(
        [
          'SANDBOX_DATABASE_PASSWORD=x',
          'SANDBOX_REDIS_PASSWORD=redis-password-1234',
          'PAYMENT_CREDENTIAL_ENCRYPTION_KEY=not-a-key',
        ].join('\n'),
      ),
    ).toThrow(/base64/i);
  });

  it('renders only the sandbox application environment', () => {
    const environment = renderSandboxEnvironment(SANDBOX_PLAN, parseSecrets(SECRET), RELEASE);
    expect(environment).toContain('EXPECTED_DATABASE_NAME=truevine_voice_sandbox');
    expect(environment).toContain('API_PORT=3011');
    expect(environment).toContain('WEB_PUBLIC_URL=https://sandbox.voice.truevinecloud.online');
    expect(environment).not.toContain('voice.truevinecloud.online/health');
    expect(environment).not.toContain('truevine_voice\n');
  });

  it('accepts only an unexpired operation-bound approval file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'truevine-sandbox-approval-'));
    temporaryDirectories.push(directory);
    const operationId = '00000000-0000-4000-8000-000000000002';
    const path = join(directory, 'approval.json');
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        action: 'provision',
        environment: 'sandbox',
        operationId,
        approvalReference: 'SANDBOX-TEST',
        operatorReference: 'owner',
        targetHost: SANDBOX_PLAN.targetHost,
        releaseSha: RELEASE,
        expiresAt: '2026-12-17T00:00:00.000Z',
      }),
      { mode: 0o600 },
    );
    chmodSync(path, 0o600);
    expect(readSandboxApproval(path, new Date('2026-12-16T12:00:00.000Z')).operationId).toBe(
      operationId,
    );
    expect(() => readSandboxApproval(path, new Date('2026-12-17T00:00:00.000Z'))).toThrow(
      /expired/i,
    );
  });
});
