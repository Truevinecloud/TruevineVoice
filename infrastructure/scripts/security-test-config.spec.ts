import { describe, expect, it } from 'vitest';

import { assertSecurityTestDatabase } from './security-test-config.mjs';

describe('security test database boundary', () => {
  it('accepts an explicitly configured isolated loopback port', () => {
    expect(
      assertSecurityTestDatabase(
        'postgresql://truevine:truevine@localhost:55433/truevine_voice',
        'test',
        '55433',
        '127.0.0.1:55433',
      ).port,
    ).toBe('55433');
  });

  it('rejects a port that is not the configured Compose port', () => {
    expect(() =>
      assertSecurityTestDatabase(
        'postgresql://truevine:truevine@localhost:55432/truevine_voice',
        'test',
        '55433',
        '127.0.0.1:55433',
      ),
    ).toThrow('port 55433');
  });

  it('rejects non-loopback and production connections', () => {
    expect(() =>
      assertSecurityTestDatabase(
        'postgresql://truevine:truevine@database.example/truevine_voice',
        'test',
        '55433',
        '127.0.0.1:55433',
      ),
    ).toThrow('port 55433');
    expect(() =>
      assertSecurityTestDatabase(
        'postgresql://truevine:truevine@localhost:55433/truevine_voice',
        'production',
        '55433',
        '127.0.0.1:55433',
      ),
    ).toThrow('port 55433');
    expect(() =>
      assertSecurityTestDatabase(
        'postgresql://truevine:truevine@localhost:55433/truevine_voice',
        'test',
        '55433',
        '127.0.0.1:55432',
      ),
    ).toThrow('port 55433');
    expect(() =>
      assertSecurityTestDatabase(
        'postgresql://truevine:truevine@localhost:55433/truevine_voice',
        'test',
        '55433',
        '0.0.0.0:55433',
      ),
    ).toThrow('port 55433');
  });
});
