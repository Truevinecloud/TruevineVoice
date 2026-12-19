import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  composeArguments,
  composeFileContents,
  localComposeConfig,
  projectNameForPath,
} from './local-compose.mjs';

describe('local Compose wrapper', () => {
  it('derives different project names for different clone paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'truevine-compose-'));
    const cloneA = join(root, 'clone-a');
    const cloneB = join(root, 'clone-b');
    mkdirSync(cloneA);
    mkdirSync(cloneB);

    expect(projectNameForPath(cloneA)).not.toBe(projectNameForPath(cloneB));
    expect(composeArguments(['ps'], projectNameForPath(cloneA))).toEqual([
      'compose',
      '-p',
      projectNameForPath(cloneA),
      '-f',
      expect.stringMatching(/docker-compose\.yml$/u),
      'ps',
    ]);
  });

  it('validates the bind host from the repository environment file', () => {
    const root = mkdtempSync(join(tmpdir(), 'truevine-compose-env-'));
    const envFile = join(root, '.env');
    writeFileSync(
      envFile,
      'LOCAL_BIND_HOST=127.0.0.2\nPOSTGRES_PORT=55433\nREDIS_PORT=56383\n',
    );
    const config = localComposeConfig({}, envFile);
    expect(config).toEqual({
      bindHost: '127.0.0.2',
      postgresPort: '55433',
      redisPort: '56383',
    });
    const contents = composeFileContents(config);
    expect(contents).toContain("'127.0.0.2:55433:5432'");
    expect(contents).toContain("'127.0.0.2:56383:6379'");

    writeFileSync(envFile, 'LOCAL_BIND_HOST=0.0.0.0\n');
    expect(() => localComposeConfig({}, envFile)).toThrow(/LOCAL_BIND_HOST/);
  });
});
