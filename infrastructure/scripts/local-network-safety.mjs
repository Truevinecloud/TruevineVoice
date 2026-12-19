const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function isValidIpv4Octet(value) {
  return /^(?:0|[1-9]\d{0,2})$/.test(value) && Number(value) <= 255;
}

export function isLoopbackHostname(hostname) {
  if (LOOPBACK_HOSTNAMES.has(hostname)) return true;

  const octets = hostname.split('.');
  return (
    octets.length === 4 &&
    octets[0] === '127' &&
    octets.slice(1).every(isValidIpv4Octet)
  );
}

export function assertLoopbackBindHost(hostname) {
  if (!isLoopbackHostname(hostname)) {
    throw new Error(
      `LOCAL_BIND_HOST must be a loopback hostname or 127.0.0.0/8 address; received ${hostname}.`,
    );
  }
  return hostname;
}
