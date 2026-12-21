/**
 * Validate the connection boundary for the disposable security harness.
 *
 * The port is supplied by the local Compose configuration so an isolated
 * project can use a free loopback port without allowing a non-loopback or
 * production connection.
 */
export function assertSecurityTestDatabase(
  databaseUrl,
  environment,
  expectedPort,
  composeBinding,
) {
  const configured = new URL(databaseUrl);
  let composePort;
  try {
    const binding = new URL(`http://${String(composeBinding ?? '').trim()}`);
    if (!['localhost', '127.0.0.1', '::1'].includes(binding.hostname)) throw new Error();
    composePort = binding.port;
  } catch {
    composePort = '';
  }
  if (
    environment === 'production' ||
    !['localhost', '127.0.0.1'].includes(configured.hostname) ||
    configured.port !== expectedPort ||
    composePort !== expectedPort
  ) {
    throw new Error(
      `Security tests require the repository's loopback Compose PostgreSQL on port ${expectedPort}.`,
    );
  }
  return configured;
}
