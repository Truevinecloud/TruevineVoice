import { describe, expect, it } from 'vitest';
import { assertLoopbackBindHost, isLoopbackHostname } from './local-network-safety.mjs';

describe('local network safety', () => {
  it.each(['localhost', '127.0.0.1', '127.0.0.2', '127.255.255.254', '::1'])(
    'accepts loopback host %s',
    (hostname) => {
      expect(isLoopbackHostname(hostname)).toBe(true);
      expect(assertLoopbackBindHost(hostname)).toBe(hostname);
    },
  );

  it.each(['0.0.0.0', '192.168.1.10', '127.256.0.1', '127.999.1.1', 'example.test'])(
    'rejects non-loopback host %s',
    (hostname) => {
      expect(isLoopbackHostname(hostname)).toBe(false);
      expect(() => assertLoopbackBindHost(hostname)).toThrow(/LOCAL_BIND_HOST/);
    },
  );
});
