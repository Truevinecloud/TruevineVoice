import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(process.cwd());
const workflow = readFileSync(
  resolve(root, '.github/workflows/campaign-browser-evidence.yml'),
  'utf8',
);
const verifier = readFileSync(
  resolve(root, 'infrastructure/scripts/verify-campaign-evidence-encryption.sh'),
  'utf8',
);
const ciWorkflow = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8');
const deploymentWorkflow = readFileSync(resolve(root, '.github/workflows/deploy.yml'), 'utf8');
const documentation = readFileSync(
  resolve(root, 'docs/release/campaign-browser-evidence.md'),
  'utf8',
);

describe('encrypted Campaigns evidence boundary', () => {
  it('requires an owner-controlled age recipient and never uploads plaintext evidence', () => {
    expect(workflow).toContain('secrets.CAMPAIGN_EVIDENCE_AGE_RECIPIENT');
    expect(workflow).toContain('^age1[[:alnum:]]+$');
    expect(workflow).toContain('age --encrypt');
    expect(workflow).toContain('campaign-evidence-${RELEASE_SHA}.tar.gz.age');
    expect(workflow).toContain('path: |');
    expect(workflow).not.toContain('            campaign-browser-artifacts\n');
    expect(workflow).not.toContain('            campaign-evidence-${{ github.sha }}.tar.gz\n');
    expect(workflow).toContain('retention-days: 90');
  });

  it('keeps the decryption key and decrypted files outside repository artifacts', () => {
    expect(verifier).toContain('age --decrypt -i "$identity"');
    expect(verifier).toContain('mktemp -d');
    expect(verifier).toContain('rm -rf "$work"');
    expect(verifier).toContain('sha256sum --strict --check SHA256SUMS');
    expect(verifier).toContain('unexpected key or ciphertext');
    expect(documentation).toContain('CAMPAIGN_EVIDENCE_AGE_RECIPIENT');
    expect(documentation).toContain('private key');
    expect(documentation).toContain('age-keygen -o campaign-evidence.agekey');
    expect(documentation).toContain('npm run verify:campaign-evidence --');
    expect(documentation).toContain('90-day retention');
  });

  it('keeps publication configuration out of normal CI and deployment gates', () => {
    expect(ciWorkflow).not.toContain('CAMPAIGN_EVIDENCE_AGE_RECIPIENT');
    expect(deploymentWorkflow).not.toContain('CAMPAIGN_EVIDENCE_AGE_RECIPIENT');
    expect(deploymentWorkflow).not.toContain('campaign-browser-evidence');
    expect(deploymentWorkflow).toContain('assertCiJobs');
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).not.toContain('needs:');
    expect(workflow).not.toContain('workflow_run:');
    expect(workflow).toContain('if: success()');
    expect(workflow.indexOf('run: npm run test:campaigns:browser')).toBeLessThan(
      workflow.indexOf('CAMPAIGN_EVIDENCE_AGE_RECIPIENT'),
    );
  });
});
