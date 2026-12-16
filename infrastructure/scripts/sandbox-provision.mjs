/**
 * Protected native-VPS sandbox provisioning.
 *
 * This file is deliberately dependency-free. It is copied from the reviewed
 * release to the VPS and can therefore run before `npm ci` has completed.
 *
 * The script never accepts a production target, never prints secret values and
 * never uses a broad PM2 or systemd operation. The apply path is intentionally
 * opt-in twice: the caller must provide SANDBOX_PROVISIONING_ENABLED=1 and
 * --confirm-sandbox, and an owner-created, operation-bound approval file must
 * still be valid.
 */

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';

const GIB = 1024 ** 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA = /^[a-f0-9]{40}$/;
const OPERATION_ID = UUID;
const SAFE_NAME = /^[a-z][a-z0-9_-]{2,63}$/;
const MAX_APPROVAL_WINDOW_MS = 24 * 60 * 60 * 1000;

export const SANDBOX_PLAN = Object.freeze({
  environment: 'sandbox',
  targetHost: '77.216.129.196',
  publicOrigin: 'https://sandbox.voice.truevinecloud.online',
  adminOrigin: 'https://sandbox-admin.voice.truevinecloud.online',
  root: '/var/www/TruevineVoice-sandbox',
  databaseName: 'truevine_voice_sandbox',
  databaseRole: 'truevine_sandbox',
  databaseHost: '127.0.0.1',
  databasePort: 5432,
  redisHost: '127.0.0.1',
  redisPort: 6380,
  redisService: 'truevine-sandbox-redis',
  redisConfig: '/etc/truevine/truevine-sandbox-redis.conf',
  redisData: '/var/lib/truevine/truevine-sandbox-redis',
  secretFile: '/etc/truevine/secrets/truevine-sandbox.env',
  webPort: 3010,
  apiPort: 3011,
  adminPort: 3012,
  nginxCustomerConfig: '/etc/nginx/sites-available/sandbox.voice.truevinecloud.online',
  nginxCustomerLink: '/etc/nginx/sites-enabled/sandbox.voice.truevinecloud.online',
  nginxAdminConfig: '/etc/nginx/sites-available/sandbox-admin.voice.truevinecloud.online',
  nginxAdminLink: '/etc/nginx/sites-enabled/sandbox-admin.voice.truevinecloud.online',
  tlsCertificate: '/etc/letsencrypt/live/sandbox.voice.truevinecloud.online/fullchain.pem',
  tlsKey: '/etc/letsencrypt/live/sandbox.voice.truevinecloud.online/privkey.pem',
  adminTlsCertificate:
    '/etc/letsencrypt/live/sandbox-admin.voice.truevinecloud.online/fullchain.pem',
  adminTlsKey: '/etc/letsencrypt/live/sandbox-admin.voice.truevinecloud.online/privkey.pem',
  processNames: Object.freeze([
    'truevine-sandbox-web',
    'truevine-sandbox-admin',
    'truevine-sandbox-api',
    'truevine-sandbox-worker',
  ]),
});

const PRODUCTION_ROOT = '/var/www/TruevineVoice';
const REQUIRED_SECRET_NAMES = Object.freeze([
  'SANDBOX_DATABASE_PASSWORD',
  'SANDBOX_REDIS_PASSWORD',
  'PAYMENT_CREDENTIAL_ENCRYPTION_KEY',
]);

export class SandboxProvisioningRefusal extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SandboxProvisioningRefusal';
    this.code = code;
  }
}

function refuse(code, message) {
  throw new SandboxProvisioningRefusal(code, message);
}

function assert(condition, code, message) {
  if (!condition) refuse(code, message);
}

/**
 * Validates the complete non-secret plan before any command is executed.
 * Keeping the production root and process names in this same assertion makes
 * accidental cross-environment reuse fail closed even if a caller edits one
 * command-line option.
 */
export function validateSandboxPlan(plan = SANDBOX_PLAN) {
  assert(
    plan.environment === 'sandbox',
    'wrong_environment',
    'Only the sandbox environment is allowed',
  );
  assert(
    plan.targetHost === SANDBOX_PLAN.targetHost,
    'wrong_target',
    'The VPS target is not approved',
  );
  assert(
    plan.root === SANDBOX_PLAN.root,
    'invalid_root',
    'The sandbox root must remain /var/www/TruevineVoice-sandbox',
  );
  assert(plan.root !== PRODUCTION_ROOT, 'production_path', 'The sandbox root cannot be production');
  assert(
    plan.databaseName === SANDBOX_PLAN.databaseName &&
      plan.databaseRole === SANDBOX_PLAN.databaseRole,
    'database_identity',
    'The sandbox database identity is fixed and cannot be changed',
  );
  assert(
    plan.databaseName !== 'truevine_voice' && plan.databaseRole !== 'truevine',
    'production_database_identity',
    'Production PostgreSQL identities are prohibited',
  );
  assert(
    plan.redisPort !== 6379,
    'production_redis_identity',
    'The production Redis port is prohibited',
  );
  assert(plan.redisHost === '127.0.0.1', 'public_redis_bind', 'Redis must bind to loopback');
  assert(
    plan.databaseHost === '127.0.0.1',
    'unexpected_database_host',
    'PostgreSQL must remain local',
  );
  assert(
    plan.redisService === SANDBOX_PLAN.redisService &&
      plan.redisConfig === SANDBOX_PLAN.redisConfig &&
      plan.redisData === SANDBOX_PLAN.redisData,
    'redis_identity',
    'Sandbox Redis identity is fixed and cannot be changed',
  );
  assert(
    plan.webPort === SANDBOX_PLAN.webPort &&
      plan.apiPort === SANDBOX_PLAN.apiPort &&
      plan.adminPort === SANDBOX_PLAN.adminPort &&
      plan.redisPort === SANDBOX_PLAN.redisPort,
    'sandbox_port_identity',
    'Sandbox ports are fixed and cannot be changed',
  );
  assert(
    plan.webPort !== 3000 && plan.apiPort !== 3001 && plan.adminPort !== 3002,
    'production_port',
    'Production application ports are prohibited',
  );
  const ports = [plan.webPort, plan.apiPort, plan.adminPort, plan.redisPort];
  assert(
    ports.every((port) => Number.isInteger(port) && port >= 1024 && port <= 65535),
    'invalid_port',
    'Sandbox ports must be valid unprivileged ports',
  );
  assert(new Set(ports).size === ports.length, 'duplicate_port', 'Sandbox ports must be distinct');
  for (const name of plan.processNames) {
    assert(
      SAFE_NAME.test(name) && name.startsWith('truevine-sandbox-'),
      'process_identity',
      `Invalid sandbox process name: ${name}`,
    );
  }
  assert(
    plan.processNames.length === 4,
    'process_identity',
    'The four sandbox processes are required',
  );
  assert(
    plan.publicOrigin === SANDBOX_PLAN.publicOrigin &&
      plan.adminOrigin === SANDBOX_PLAN.adminOrigin,
    'public_origin',
    'Sandbox HTTPS origins are fixed',
  );
  for (const path of [
    plan.redisConfig,
    plan.redisData,
    plan.secretFile,
    plan.nginxCustomerConfig,
    plan.nginxCustomerLink,
    plan.nginxAdminConfig,
    plan.nginxAdminLink,
  ]) {
    assert(
      typeof path === 'string' && !path.includes(PRODUCTION_ROOT),
      'production_path',
      `Sandbox path is unsafe: ${path}`,
    );
  }
  return plan;
}

function safeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function command(command, args = [], options = {}) {
  try {
    return execFileSync(command, args, {
      cwd: options.cwd,
      encoding: 'utf8',
      input: options.input,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: options.timeout ?? 30 * 60 * 1000,
      env: options.env ?? process.env,
    });
  } catch (error) {
    throw new Error(`Sandbox command failed: ${command} ${args.join(' ')} (${safeError(error)})`, {
      cause: error,
    });
  }
}

function sudo(args, options = {}) {
  return command('sudo', ['-n', ...args], options);
}

function safeOutput(line) {
  process.stdout.write(`${line}\n`);
}

function assertLinuxOperator() {
  assert(process.platform === 'linux', 'linux_required', 'Sandbox provisioning runs only on Linux');
  assert(
    process.getuid?.() !== 0,
    'root_forbidden',
    'Run as the dedicated deployment account, not root',
  );
  assert(
    process.env.SUDO_USER !== 'root',
    'root_forbidden',
    'Root is not an approved deployment identity',
  );
}

function assertAbsolutePath(path, name) {
  assert(
    typeof path === 'string' && (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)),
    'invalid_path',
    `${name} must be absolute`,
  );
  assert(!path.includes('\0'), 'invalid_path', `${name} contains an invalid character`);
}

function assertOperationId(operationId) {
  assert(
    OPERATION_ID.test(operationId ?? ''),
    'invalid_operation_id',
    'operation-id must be a UUID',
  );
}

function readPrivateFile(path, label) {
  assertAbsolutePath(path, label);
  const info = lstatSync(path);
  assert(info.isFile(), 'unsafe_private_file', `${label} must be a regular file`);
  if (process.platform === 'linux') {
    assert(
      (info.mode & 0o077) === 0,
      'unsafe_private_file',
      `${label} must not be group/world readable`,
    );
  }
  try {
    return readFileSync(path, 'utf8');
  } catch {
    // Owner-created approval files may be root-owned. The deployment account
    // may read the file only through its already-authorized, non-interactive
    // sudo rule; the contents are still parsed and never printed.
    return sudo(['cat', path]);
  }
}

export function readSandboxApproval(path, now = new Date(), expectedAction = 'provision') {
  const raw = readPrivateFile(path, 'approval file');
  let approval;
  try {
    approval = JSON.parse(raw);
  } catch {
    refuse('invalid_approval', 'Approval file is not valid JSON');
  }
  assert(
    approval && typeof approval === 'object' && !Array.isArray(approval),
    'invalid_approval',
    'Approval must be an object',
  );
  for (const key of [
    'environment',
    'operationId',
    'approvalReference',
    'operatorReference',
    'expiresAt',
    'targetHost',
    'releaseSha',
  ]) {
    assert(
      typeof approval[key] === 'string' && approval[key].length > 0,
      'invalid_approval',
      `Approval field ${key} is required`,
    );
  }
  assert(approval.version === 1, 'invalid_approval', 'Approval version is unsupported');
  assert(
    approval.action === expectedAction,
    'invalid_approval',
    `Approval action must be ${expectedAction}`,
  );
  assert(approval.environment === 'sandbox', 'invalid_approval', 'Approval is not for sandbox');
  assert(
    approval.targetHost === SANDBOX_PLAN.targetHost,
    'invalid_approval',
    'Approval target is not the approved VPS',
  );
  assert(
    OPERATION_ID.test(approval.operationId),
    'invalid_approval',
    'Approval operation id is invalid',
  );
  assert(SHA.test(approval.releaseSha), 'invalid_approval', 'Approval release SHA is invalid');
  const expiresAt = Date.parse(approval.expiresAt);
  assert(Number.isFinite(expiresAt), 'invalid_approval', 'Approval expiry is invalid');
  const nowMs = now.getTime();
  assert(expiresAt > nowMs, 'approval_expired', 'Approval has expired');
  assert(
    expiresAt <= nowMs + MAX_APPROVAL_WINDOW_MS,
    'invalid_approval',
    'Approval expiry exceeds 24 hours',
  );
  return Object.freeze(approval);
}

function parseArguments(argv) {
  const options = { mode: null };
  const names = new Map([
    ['--operation-id', 'operationId'],
    ['--approval-file', 'approvalFile'],
    ['--release-sha', 'releaseSha'],
    ['--source-directory', 'sourceDirectory'],
    ['--deployment-user', 'deploymentUser'],
    ['--organization-id', 'organizationId'],
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--dry-run' || argument === '--apply' || argument === '--bind-organization') {
      assert(options.mode === null, 'invalid_arguments', 'Choose exactly one operation mode');
      options.mode = argument.slice(2);
      continue;
    }
    if (argument === '--confirm-sandbox') {
      options.confirmSandbox = true;
      continue;
    }
    const key = names.get(argument);
    if (!key || options[key] !== undefined || argv[index + 1] === undefined) {
      refuse('invalid_arguments', `Unsupported or incomplete argument: ${argument}`);
    }
    options[key] = argv[++index];
  }
  return options;
}

function requirePlanInputs(options, plan) {
  assertOperationId(options.operationId);
  assert(
    options.releaseSha === undefined || SHA.test(options.releaseSha),
    'invalid_release',
    'release-sha must be a full lowercase commit SHA',
  );
  if (options.deploymentUser !== undefined) {
    assert(
      /^[a-z_][a-z0-9_-]*$/.test(options.deploymentUser),
      'invalid_user',
      'deployment-user is invalid',
    );
    assert(
      options.deploymentUser !== 'root',
      'root_forbidden',
      'The deployment user cannot be root',
    );
  }
  if (options.sourceDirectory !== undefined)
    assertAbsolutePath(options.sourceDirectory, 'source-directory');
  if (options.approvalFile !== undefined) assertAbsolutePath(options.approvalFile, 'approval-file');
  validateSandboxPlan(plan);
}

function parseSecrets(raw) {
  let parsed;
  try {
    parsed = parseEnv(raw);
  } catch {
    refuse('invalid_secret_file', 'The sandbox secret file is not a valid environment file');
  }
  for (const name of REQUIRED_SECRET_NAMES) {
    assert(
      typeof parsed[name] === 'string' && parsed[name].trim().length > 0,
      'missing_secret',
      `The sandbox secret manager materialization is missing ${name}`,
    );
  }
  for (const name of REQUIRED_SECRET_NAMES) {
    assert(
      !/[\0\r\n]/.test(parsed[name]),
      'invalid_secret',
      `${name} contains an invalid character`,
    );
  }
  assert(
    /^[A-Za-z0-9+/]{43}=$/.test(parsed.PAYMENT_CREDENTIAL_ENCRYPTION_KEY) &&
      Buffer.from(parsed.PAYMENT_CREDENTIAL_ENCRYPTION_KEY, 'base64').length === 32,
    'invalid_secret',
    'PAYMENT_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key',
  );
  assert(
    /^[A-Za-z0-9._~!$%^&*+=:@-]{16,256}$/.test(parsed.SANDBOX_REDIS_PASSWORD),
    'invalid_secret',
    'SANDBOX_REDIS_PASSWORD must be 16-256 safe non-whitespace characters',
  );
  return parsed;
}

function readSandboxSecrets(plan) {
  // `sudo cat` keeps the materialized secret manager file root-controlled while
  // never placing its contents in argv, stdout or a log.
  return parseSecrets(sudo(['cat', plan.secretFile]));
}

function urlEncodeSecret(value) {
  return encodeURIComponent(value);
}

export function renderSandboxEnvironment(plan, secrets, releaseSha) {
  validateSandboxPlan(plan);
  assert(SHA.test(releaseSha), 'invalid_release', 'A full release SHA is required');
  const values = {
    NODE_ENV: 'production',
    APP_VERSION: releaseSha,
    API_HOST: '127.0.0.1',
    API_PORT: String(plan.apiPort),
    EXPECTED_DATABASE_NAME: plan.databaseName,
    DATABASE_URL: `postgresql://${plan.databaseRole}:${urlEncodeSecret(secrets.SANDBOX_DATABASE_PASSWORD)}@${plan.databaseHost}:${plan.databasePort}/${plan.databaseName}?schema=public`,
    REDIS_URL: `redis://:${urlEncodeSecret(secrets.SANDBOX_REDIS_PASSWORD)}@${plan.redisHost}:${plan.redisPort}`,
    WEB_PUBLIC_URL: plan.publicOrigin,
    PAYMENT_CREDENTIAL_ENCRYPTION_KEY: secrets.PAYMENT_CREDENTIAL_ENCRYPTION_KEY,
    PUBLIC_REGISTRATION_ENABLED: 'false',
    EMAIL_TRANSPORT: 'none',
  };
  if (
    typeof secrets.MTN_SANDBOX_ORGANIZATION_ID === 'string' &&
    secrets.MTN_SANDBOX_ORGANIZATION_ID.trim()
  ) {
    assert(
      UUID.test(secrets.MTN_SANDBOX_ORGANIZATION_ID),
      'invalid_secret',
      'MTN_SANDBOX_ORGANIZATION_ID must be a UUID',
    );
    values.MTN_SANDBOX_ORGANIZATION_ID = secrets.MTN_SANDBOX_ORGANIZATION_ID.toLowerCase();
  }
  return `${Object.entries(values)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')}\n`;
}

function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function assertDatabaseIdentity(plan) {
  const current = sudo(
    [
      '-u',
      'postgres',
      '--',
      'psql',
      '-X',
      '-A',
      '-t',
      '-v',
      'ON_ERROR_STOP=1',
      '-d',
      'postgres',
      '-c',
      'SELECT current_database()',
    ],
    { timeout: 30_000 },
  ).trim();
  assert(
    current === 'postgres',
    'postgres_identity',
    'PostgreSQL administrator connection did not reach postgres',
  );
  const rows = sudo(
    [
      '-u',
      'postgres',
      '--',
      'psql',
      '-X',
      '-A',
      '-t',
      '-F',
      '\t',
      '-v',
      'ON_ERROR_STOP=1',
      '-d',
      'postgres',
      '-c',
      `SELECT datname, pg_get_userbyid(datdba) FROM pg_database WHERE datname IN (${sqlLiteral(plan.databaseName)}, 'truevine_voice')`,
    ],
    { timeout: 30_000 },
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split('\t'));
  for (const [databaseName, owner] of rows) {
    assert(
      databaseName !== 'truevine_voice' || owner === 'truevine',
      'production_database_identity',
      'The production database owner identity is not the expected one',
    );
    assert(
      databaseName !== plan.databaseName || owner === plan.databaseRole,
      'sandbox_database_identity',
      'The sandbox database exists with an unexpected owner',
    );
  }
  const ownedDatabases = sudo(
    [
      '-u',
      'postgres',
      '--',
      'psql',
      '-X',
      '-A',
      '-t',
      '-v',
      'ON_ERROR_STOP=1',
      '-d',
      'postgres',
      '-c',
      `SELECT datname FROM pg_database WHERE pg_get_userbyid(datdba) = ${sqlLiteral(plan.databaseRole)}`,
    ],
    { timeout: 30_000 },
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  assert(
    ownedDatabases.every((databaseName) => databaseName === plan.databaseName),
    'sandbox_database_identity',
    'The sandbox role owns an unexpected PostgreSQL database',
  );
  const roleFlags = sudo(
    [
      '-u',
      'postgres',
      '--',
      'psql',
      '-X',
      '-A',
      '-t',
      '-F',
      '\t',
      '-v',
      'ON_ERROR_STOP=1',
      '-d',
      'postgres',
      '-c',
      `SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = ${sqlLiteral(plan.databaseRole)}`,
    ],
    { timeout: 30_000 },
  )
    .trim()
    .split('\t');
  if (roleFlags.length === 5) {
    assert(
      roleFlags.every((flag) => flag === 'f'),
      'sandbox_role_privileges',
      'The sandbox PostgreSQL role has an elevated privilege',
    );
  }
  return rows;
}

function assertRequiredCommands() {
  for (const name of [
    'sudo',
    'node',
    'npm',
    'pm2',
    'psql',
    'redis-server',
    'redis-cli',
    'systemctl',
    'nginx',
    'ss',
    'getent',
  ]) {
    try {
      command('sh', ['-c', `command -v ${name}`], { timeout: 10_000 });
    } catch {
      refuse('missing_command', `Required native command is unavailable: ${name}`);
    }
  }
}

function capturePm2() {
  let parsed;
  try {
    parsed = JSON.parse(command('pm2', ['jlist'], { timeout: 30_000 }));
  } catch {
    refuse('pm2_unavailable', 'PM2 state could not be read');
  }
  assert(Array.isArray(parsed), 'pm2_unavailable', 'PM2 returned an invalid process list');
  return parsed;
}

function assertPm2Boundary(plan, processes) {
  const productionNames = new Set([
    'truevine-web',
    'truevine-admin',
    'truevine-api',
    'truevine-worker',
  ]);
  for (const process of processes) {
    if (productionNames.has(process.name)) {
      assert(
        !plan.processNames.includes(process.name),
        'process_collision',
        `Sandbox process collides with production process ${process.name}`,
      );
    }
    if (plan.processNames.includes(process.name)) {
      assert(
        typeof process.pm2_env?.pm_cwd === 'string' &&
          process.pm2_env.pm_cwd.replace(/\\/g, '/').startsWith(`${plan.root}/`),
        'process_boundary',
        `Existing sandbox process is outside ${plan.root}`,
      );
    }
  }
}

function assertPorts(plan) {
  const all = command('ss', ['-Hln'], { timeout: 10_000 });
  for (const port of [plan.webPort, plan.apiPort, plan.adminPort, plan.redisPort]) {
    const matches = all.split(/\r?\n/).filter((line) => new RegExp(`(?:^|:)${port}\\s`).test(line));
    if (matches.length > 0 && port === plan.redisPort) {
      try {
        sudo(['systemctl', 'is-active', '--quiet', plan.redisService]);
      } catch {
        refuse('port_collision', `Sandbox Redis port ${port} is already occupied`);
      }
    }
    if (matches.length > 0 && port !== plan.redisPort) {
      // A second run may already own the sandbox ports. PM2 ownership is
      // checked separately; an unknown listener is never overwritten.
      const owned = capturePm2().some((entry) => plan.processNames.includes(entry.name));
      assert(owned, 'port_collision', `Sandbox port ${port} is already occupied`);
    }
  }
}

function assertCapacity(plan) {
  const filesystemPath = existsSync(plan.root) ? plan.root : dirname(plan.root);
  const disk = command('df', ['-Pk', filesystemPath], { timeout: 10_000 })
    .trim()
    .split(/\r?\n/)
    .at(-1)
    ?.trim()
    .split(/\s+/);
  const memory = command('free', ['-b'], { timeout: 10_000 })
    .split(/\r?\n/)
    .find((line) => /^Mem:\s/.test(line))
    ?.trim()
    .split(/\s+/);
  const availableBytes = Number(disk?.[3]) * 1024;
  const availableMemoryBytes = Number(memory?.[6]);
  assert(
    Number.isSafeInteger(availableBytes) && availableBytes >= 10 * GIB,
    'capacity_disk',
    'At least 10 GiB of filesystem space is required',
  );
  assert(
    Number.isSafeInteger(availableMemoryBytes) && availableMemoryBytes >= 2 * GIB,
    'capacity_memory',
    'At least 2 GiB of available memory is required',
  );
  return { availableBytes, availableMemoryBytes };
}

function preflight(plan, _options, { requireSecrets = false } = {}) {
  validateSandboxPlan(plan);
  assertLinuxOperator();
  assertRequiredCommands();
  command('sudo', ['-n', 'true'], { timeout: 10_000 });
  assertCapacity(plan);
  assertPorts(plan);
  assertPm2Boundary(plan, capturePm2());
  assertDatabaseIdentity(plan);
  for (const host of [
    'sandbox.voice.truevinecloud.online',
    'sandbox-admin.voice.truevinecloud.online',
  ]) {
    const dns = command('getent', ['ahostsv4', host], { timeout: 10_000 });
    assert(
      dns.includes(plan.targetHost),
      'dns_target',
      `${host} does not resolve to the approved VPS`,
    );
  }
  try {
    command('id', ['redis'], { timeout: 10_000 });
  } catch {
    refuse('redis_identity', 'The native redis service account is unavailable');
  }
  for (const path of [
    plan.tlsCertificate,
    plan.tlsKey,
    plan.adminTlsCertificate,
    plan.adminTlsKey,
  ]) {
    try {
      sudo(['test', '-r', path]);
    } catch {
      refuse('tls_missing', `Required TLS material is unavailable for ${path}`);
    }
  }
  try {
    sudo(['nginx', '-t'], { timeout: 30_000 });
  } catch {
    refuse('nginx_invalid', 'The existing Nginx configuration is not valid');
  }
  if (requireSecrets) readSandboxSecrets(plan);
  safeOutput(
    `SANDBOX_PREFLIGHT ${JSON.stringify({
      environment: plan.environment,
      targetHost: plan.targetHost,
      publicOrigin: plan.publicOrigin,
      adminOrigin: plan.adminOrigin,
      databaseName: plan.databaseName,
      redisPort: plan.redisPort,
      applicationPorts: [plan.webPort, plan.apiPort, plan.adminPort],
      processNames: plan.processNames,
    })}`,
  );
}

function writePrivilegedFile(path, contents, owner, group, mode = '0640') {
  const temporaryDirectory = `/tmp/truevine-sandbox-${process.pid}`;
  mkdirSync(temporaryDirectory, { recursive: true, mode: 0o700 });
  const temporary = join(
    temporaryDirectory,
    `${process.pid}-${Math.random().toString(16).slice(2)}`,
  );
  try {
    writeFileSync(temporary, contents, { encoding: 'utf8', mode: 0o600 });
    sudo(['install', '-o', owner, '-g', group, '-m', mode, temporary, path]);
  } finally {
    rmSync(temporary, { force: true });
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

function ensureDirectories(plan, deploymentUser, group) {
  for (const directory of [
    plan.root,
    join(plan.root, 'incoming'),
    join(plan.root, 'releases'),
    plan.redisData,
  ]) {
    const owner = directory === plan.redisData ? 'redis' : deploymentUser;
    const ownerGroup = directory === plan.redisData ? 'redis' : group;
    const mode = directory === plan.redisData ? '0750' : '0750';
    sudo(['install', '-d', '-o', owner, '-g', ownerGroup, '-m', mode, directory]);
  }
}

function provisionDatabase(plan, secrets) {
  assertDatabaseIdentity(plan);
  const role = sqlLiteral(plan.databaseRole);
  const password = sqlLiteral(secrets.SANDBOX_DATABASE_PASSWORD);
  const database = sqlLiteral(plan.databaseName);
  const sql = [
    'DO $sandbox$',
    'BEGIN',
    `  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${role}) THEN`,
    `    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', ${role}, ${password});`,
    '  ELSE',
    `    EXECUTE format('ALTER ROLE %I LOGIN PASSWORD %L', ${role}, ${password});`,
    '  END IF;',
    'END',
    '$sandbox$;',
    `ALTER ROLE ${plan.databaseRole} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;`,
    `SELECT format('CREATE DATABASE %I OWNER %I', ${database}, ${role}) WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = ${database}) \\gexec`,
    `ALTER DATABASE ${plan.databaseName} OWNER TO ${plan.databaseRole};`,
  ].join('\n');
  try {
    sudo(['-u', 'postgres', '--', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres'], {
      input: `${sql}\n`,
      timeout: 30_000,
    });
  } catch {
    refuse(
      'database_provisioning_failed',
      'Sandbox PostgreSQL provisioning failed; inspect protected operator logs',
    );
  }
  const identity = sudo(
    [
      '-u',
      'postgres',
      '--',
      'psql',
      '-X',
      '-A',
      '-t',
      '-v',
      'ON_ERROR_STOP=1',
      '-d',
      plan.databaseName,
      '-c',
      `SELECT current_database() || ':' || pg_get_userbyid(datdba) FROM pg_database WHERE datname = ${database}`,
    ],
    { timeout: 30_000 },
  ).trim();
  assert(
    identity === `${plan.databaseName}:${plan.databaseRole}`,
    'sandbox_database_identity',
    'Sandbox database identity verification failed',
  );
}

function redisConfig(plan, password) {
  assert(
    !/\s/.test(password),
    'invalid_secret',
    'SANDBOX_REDIS_PASSWORD must not contain whitespace',
  );
  return [
    '# Managed by Truevine Voice sandbox provisioning. Do not edit manually.',
    `bind ${plan.redisHost}`,
    'protected-mode yes',
    `port ${plan.redisPort}`,
    `requirepass ${password}`,
    `dir ${plan.redisData}`,
    'dbfilename dump.rdb',
    'appendonly yes',
    'appendfilename appendonly.aof',
    'save 60 1',
    'daemonize no',
    'supervised systemd',
    '',
  ].join('\n');
}

function redisUnit(plan, redisBinary) {
  return [
    '# Managed by Truevine Voice sandbox provisioning. Do not edit manually.',
    '[Unit]',
    'Description=Truevine Voice isolated sandbox Redis',
    'After=network.target',
    '',
    '[Service]',
    'Type=notify',
    `ExecStart=${redisBinary} ${plan.redisConfig}`,
    'User=redis',
    'Group=redis',
    'Restart=on-failure',
    'RestartSec=2',
    'NoNewPrivileges=true',
    'PrivateTmp=true',
    `ReadWritePaths=${plan.redisData}`,
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n');
}

function provisionRedis(plan, secrets) {
  const redisBinary = command('sh', ['-c', 'command -v redis-server'], { timeout: 10_000 }).trim();
  const unitPath = `/etc/systemd/system/${plan.redisService}.service`;
  const unit = redisUnit(plan, redisBinary);
  const config = redisConfig(plan, secrets.SANDBOX_REDIS_PASSWORD);
  let existingConfig = null;
  try {
    existingConfig = sudo(['cat', plan.redisConfig]);
  } catch {
    // The first apply creates the reviewed configuration.
  }
  if (existingConfig !== null) {
    assert(
      existingConfig.startsWith('# Managed by Truevine Voice sandbox provisioning.'),
      'existing_config_conflict',
      'Existing sandbox Redis configuration is not managed by this workflow',
    );
  }
  let existingUnit = null;
  try {
    existingUnit = sudo(['cat', unitPath]);
    assert(
      existingUnit === unit,
      'existing_service_conflict',
      `Existing ${plan.redisService} unit is not the reviewed unit`,
    );
  } catch (error) {
    if (error instanceof SandboxProvisioningRefusal) throw error;
  }
  writePrivilegedFile(plan.redisConfig, config, 'root', 'redis', '0640');
  if (existingUnit === null) writePrivilegedFile(unitPath, unit, 'root', 'root', '0644');
  sudo(['systemctl', 'daemon-reload'], { timeout: 30_000 });
  sudo(['systemctl', 'enable', '--now', plan.redisService], { timeout: 60_000 });
  try {
    command('redis-cli', ['-h', plan.redisHost, '-p', String(plan.redisPort), 'ping'], {
      env: { ...process.env, REDISCLI_AUTH: secrets.SANDBOX_REDIS_PASSWORD },
      timeout: 10_000,
    });
  } catch {
    refuse('redis_provisioning_failed', 'Sandbox Redis did not answer its loopback health probe');
  }
}

function materializeEnvironment(plan, secrets, deploymentUser, group, releaseSha) {
  const environment = renderSandboxEnvironment(plan, secrets, releaseSha);
  writePrivilegedFile(join(plan.root, '.env'), environment, deploymentUser, group, '0640');
}

function validateSource(plan, sourceDirectory, releaseSha) {
  assertAbsolutePath(sourceDirectory, 'source-directory');
  assert(SHA.test(releaseSha), 'invalid_release', 'A full release SHA is required');
  const source = realpathSync(sourceDirectory);
  const incomingPrefix = `${plan.root}/incoming/`;
  assert(
    source.startsWith(incomingPrefix),
    'source_boundary',
    'Source must be under the sandbox incoming directory',
  );
  assert(
    !existsSync(join(source, '.env')),
    'source_secret',
    'The source archive must not contain .env',
  );
  writeFileSync(join(source, 'REVISION'), `${releaseSha}\n`, { mode: 0o640 });
  return source;
}

function runAsDeployment(commandName, args, cwd) {
  return command(commandName, args, { cwd });
}

function buildRelease(source, plan) {
  const nodeVersion = readFileSync(join(source, '.nvmrc'), 'utf8').trim();
  assert(
    process.version === `v${nodeVersion}`,
    'runtime_version',
    'Node runtime does not match the reviewed .nvmrc',
  );
  const packageJson = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
  assert(
    packageJson.packageManager === `npm@${command('npm', ['--version'], { cwd: source }).trim()}`,
    'runtime_version',
    'npm runtime does not match packageManager',
  );
  runAsDeployment('npm', ['ci', '--include=dev'], source);
  runAsDeployment('npm', ['run', 'prisma:generate'], source);
  runAsDeployment('npm', ['run', 'prisma:validate'], source);
  runAsDeployment('npm', ['run', 'build'], source);
  for (const file of [
    'apps/web/.next/BUILD_ID',
    'apps/admin/.next/BUILD_ID',
    'apps/api/dist/main.js',
    'apps/worker/dist/main.js',
  ]) {
    assert(existsSync(join(source, file)), 'build_missing', `Sandbox build is missing ${file}`);
  }
  void plan;
}

function migrate(source) {
  runAsDeployment('npm', ['run', 'prisma:migrate:deploy'], source);
}

function sandboxProcesses(plan, processes) {
  return processes.filter((entry) => plan.processNames.includes(entry.name));
}

function switchSandboxProcesses(plan, release) {
  const current = capturePm2();
  const existing = sandboxProcesses(plan, current);
  if (existing.length > 0) {
    command('pm2', ['delete', ...existing.map((entry) => entry.name)], { cwd: release });
  }
  command(
    'pm2',
    [
      'start',
      join(release, 'infrastructure/pm2/ecosystem.sandbox.config.js'),
      '--only',
      plan.processNames.join(','),
      '--update-env',
    ],
    { cwd: release },
  );
}

function verifySandboxProcesses(plan, release, releaseSha) {
  const processes = capturePm2();
  for (const name of plan.processNames) {
    const matches = processes.filter((entry) => entry.name === name);
    assert(
      matches.length === 1,
      'process_verification',
      `Expected exactly one sandbox process: ${name}`,
    );
    const env = matches[0].pm2_env;
    assert(
      env?.status === 'online',
      'process_verification',
      `Sandbox process is not online: ${name}`,
    );
    assert(
      env?.APP_VERSION === releaseSha,
      'process_verification',
      `Sandbox process has the wrong release: ${name}`,
    );
    assert(
      typeof env?.pm_cwd === 'string' &&
        env.pm_cwd.replace(/\\/g, '/') ===
          `${release.replace(/\\/g, '/')}/apps/${name.slice('truevine-sandbox-'.length)}`,
      'process_verification',
      `Sandbox process has the wrong working directory: ${name}`,
    );
  }
}

async function verifyHttp(url, expectedStatus = 200) {
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  });
  assert(
    response.status === expectedStatus,
    'http_verification',
    `Sandbox HTTP check returned ${response.status}`,
  );
  return response;
}

function switchCurrent(plan, release) {
  const current = join(plan.root, 'current');
  const temporary = `${current}.${process.pid}`;
  symlinkSync(release, temporary);
  try {
    renameSync(temporary, current);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

function managedNginxPath(path, expectedMarker) {
  let present = false;
  try {
    sudo(['test', '-e', path]);
    present = true;
  } catch {
    // The first sandbox apply creates the path.
  }
  if (!present) return;
  const existing = sudo(['cat', path]);
  assert(
    existing.includes(expectedMarker),
    'nginx_boundary',
    `Existing sandbox Nginx path is not managed: ${path}`,
  );
}

function managedNginxLink(path, target) {
  let present = false;
  try {
    sudo(['test', '-e', path]);
    present = true;
  } catch {
    // The first sandbox apply creates the link.
  }
  if (!present) return;
  let actual;
  try {
    actual = sudo(['readlink', '-f', path]).trim();
  } catch {
    refuse('nginx_boundary', `Existing sandbox Nginx link is not readable: ${path}`);
  }
  assert(
    actual === target,
    'nginx_boundary',
    `Existing sandbox Nginx link points elsewhere: ${path}`,
  );
}

function installNginx(plan, source) {
  const customer = readFileSync(
    join(source, 'infrastructure/nginx/sandbox.voice.truevinecloud.online.conf'),
    'utf8',
  );
  const admin = readFileSync(
    join(source, 'infrastructure/nginx/sandbox-admin.voice.truevinecloud.online.conf'),
    'utf8',
  );
  assert(
    !customer.includes(PRODUCTION_ROOT) && !admin.includes(PRODUCTION_ROOT),
    'nginx_boundary',
    'Sandbox Nginx template refers to production',
  );
  managedNginxPath(plan.nginxCustomerConfig, 'Isolated MTN sandbox customer host only.');
  managedNginxPath(plan.nginxAdminConfig, 'Isolated MTN sandbox Operations/Admin host only.');
  managedNginxLink(plan.nginxCustomerLink, plan.nginxCustomerConfig);
  managedNginxLink(plan.nginxAdminLink, plan.nginxAdminConfig);
  writePrivilegedFile(plan.nginxCustomerConfig, customer, 'root', 'root', '0644');
  writePrivilegedFile(plan.nginxAdminConfig, admin, 'root', 'root', '0644');
  sudo(['ln', '-sfn', plan.nginxCustomerConfig, plan.nginxCustomerLink]);
  sudo(['ln', '-sfn', plan.nginxAdminConfig, plan.nginxAdminLink]);
  sudo(['nginx', '-t'], { timeout: 30_000 });
  sudo(['systemctl', 'reload', 'nginx'], { timeout: 30_000 });
}

function rollbackSandboxProcesses(plan, previousRelease) {
  const current = capturePm2();
  const existing = sandboxProcesses(plan, current);
  if (existing.length > 0)
    command('pm2', ['delete', ...existing.map((entry) => entry.name)], { timeout: 30_000 });
  if (previousRelease) {
    command(
      'pm2',
      [
        'start',
        join(previousRelease, 'infrastructure/pm2/ecosystem.sandbox.config.js'),
        '--only',
        plan.processNames.join(','),
        '--update-env',
      ],
      { cwd: previousRelease },
    );
  }
  command('pm2', ['save'], { timeout: 30_000 });
}

function previousSandboxRelease(plan) {
  const current = join(plan.root, 'current');
  let info;
  try {
    info = lstatSync(current);
  } catch {
    return null;
  }
  assert(info.isSymbolicLink(), 'current_boundary', 'Sandbox current must be a symlink');
  const release = realpathSync(current);
  assert(
    release.startsWith(`${plan.root}/releases/`),
    'current_boundary',
    'Sandbox current points outside the sandbox releases directory',
  );
  return release;
}

async function apply(plan, options) {
  assert(
    options.confirmSandbox === true,
    'confirmation_required',
    'Sandbox apply requires --confirm-sandbox',
  );
  assert(
    process.env.SANDBOX_PROVISIONING_ENABLED === '1',
    'authorization_required',
    'SANDBOX_PROVISIONING_ENABLED=1 is required',
  );
  assert(options.approvalFile, 'approval_required', 'An owner approval file is required');
  assert(
    options.releaseSha && SHA.test(options.releaseSha),
    'invalid_release',
    'A full release SHA is required',
  );
  const approval = readSandboxApproval(options.approvalFile);
  assert(
    approval.operationId === options.operationId,
    'approval_mismatch',
    'Approval operation does not match the requested operation',
  );
  assert(
    approval.releaseSha === options.releaseSha,
    'approval_mismatch',
    'Approval release does not match the requested release',
  );
  const deploymentUser = options.deploymentUser ?? userInfo().username;
  assert(
    deploymentUser === userInfo().username,
    'deployment_user_mismatch',
    'The deployment user must be the current non-root SSH user',
  );
  const group = command('id', ['-gn', deploymentUser], { timeout: 10_000 }).trim();
  preflight(plan, options, { requireSecrets: true });
  const source = validateSource(plan, options.sourceDirectory ?? process.cwd(), options.releaseSha);
  const secrets = readSandboxSecrets(plan);
  const previous = previousSandboxRelease(plan);
  const previousEnvironment = previous ? sudo(['cat', join(plan.root, '.env')]) : null;
  const release = join(plan.root, 'releases', `${options.releaseSha}-${options.operationId}`);
  assert(
    !existsSync(release),
    'release_exists',
    'The operation-bound release directory already exists',
  );
  ensureDirectories(plan, deploymentUser, group);
  provisionDatabase(plan, secrets);
  provisionRedis(plan, secrets);
  materializeEnvironment(plan, secrets, deploymentUser, group, options.releaseSha);
  symlinkSync(join(plan.root, '.env'), join(source, '.env'));
  buildRelease(source, plan);
  migrate(source);
  renameSync(source, release);
  let activated = false;
  try {
    switchSandboxProcesses(plan, release);
    verifySandboxProcesses(plan, release, options.releaseSha);
    const api = await verifyHttp(`http://127.0.0.1:${plan.apiPort}/health`);
    const report = await api.json();
    assert(
      report.status === 'ok' &&
        report.service === 'truevine-voice-api' &&
        report.environment === 'production' &&
        report.version === options.releaseSha &&
        report.dependencies?.postgres?.status === 'up' &&
        report.dependencies?.redis?.status === 'up',
      'api_verification',
      'Sandbox API dependency health did not pass',
    );
    installNginx(plan, release);
    await verifyHttp(`${plan.publicOrigin}/health`);
    writeFileSync(join(release, 'READY'), `${options.releaseSha}\n`, { mode: 0o640 });
    command('pm2', ['save'], { timeout: 30_000 });
    switchCurrent(plan, release);
    activated = true;
    safeOutput(
      `SANDBOX_APPLIED ${JSON.stringify({
        environment: plan.environment,
        operationId: options.operationId,
        releaseSha: options.releaseSha,
        publicOrigin: plan.publicOrigin,
        adminOrigin: plan.adminOrigin,
        databaseName: plan.databaseName,
        redisPort: plan.redisPort,
      })}`,
    );
  } catch (error) {
    if (previousEnvironment !== null) {
      try {
        writePrivilegedFile(
          join(plan.root, '.env'),
          previousEnvironment,
          deploymentUser,
          group,
          '0640',
        );
      } catch {
        // Preserve the original failure; the named process rollback below still
        // gives the operator a bounded reconciliation target.
      }
    }
    try {
      rollbackSandboxProcesses(plan, previous);
    } catch {
      // The original error is the useful failure; the operator must inspect the
      // named sandbox processes if rollback itself needs intervention.
    }
    throw error;
  } finally {
    if (!activated && existsSync(release)) {
      // A failed activation never removes the previous release or database.
      // Only this operation's unactivated release is safe to retire.
      rmSync(release, { recursive: true, force: true });
    }
  }
}

function bindOrganization(plan, options) {
  assert(
    options.confirmSandbox === true,
    'confirmation_required',
    'Organization binding requires --confirm-sandbox',
  );
  assert(
    process.env.SANDBOX_PROVISIONING_ENABLED === '1',
    'authorization_required',
    'SANDBOX_PROVISIONING_ENABLED=1 is required',
  );
  assert(
    UUID.test(options.organizationId ?? ''),
    'invalid_organization',
    'organization-id must be a UUID',
  );
  const approval = readSandboxApproval(options.approvalFile, new Date(), 'bind-organization');
  assert(
    approval.operationId === options.operationId,
    'approval_mismatch',
    'Approval operation does not match the requested operation',
  );
  const raw = readSandboxSecrets(plan);
  raw.MTN_SANDBOX_ORGANIZATION_ID = options.organizationId.toLowerCase();
  const currentEnvironment = parseEnv(sudo(['cat', join(plan.root, '.env')]));
  const releaseSha = currentEnvironment.APP_VERSION ?? '0000000000000000000000000000000000000000';
  assert(
    approval.releaseSha === releaseSha,
    'approval_mismatch',
    'Approval release does not match the current sandbox release',
  );
  const deploymentUser = options.deploymentUser ?? userInfo().username;
  const group = command('id', ['-gn', deploymentUser], { timeout: 10_000 }).trim();
  materializeEnvironment(
    plan,
    raw,
    deploymentUser,
    group,
    SHA.test(releaseSha) ? releaseSha : '0000000000000000000000000000000000000000',
  );
  const processes = capturePm2();
  const existing = sandboxProcesses(plan, processes);
  if (existing.length > 0) {
    command('pm2', ['delete', ...existing.map((entry) => entry.name)], { timeout: 30_000 });
    command(
      'pm2',
      [
        'start',
        join(plan.root, 'current/infrastructure/pm2/ecosystem.sandbox.config.js'),
        '--only',
        plan.processNames.join(','),
        '--update-env',
      ],
      { cwd: plan.root },
    );
    command('pm2', ['save'], { timeout: 30_000 });
  }
  safeOutput(
    `SANDBOX_ORGANIZATION_BOUND ${JSON.stringify({
      environment: plan.environment,
      operationId: options.operationId,
      organizationId: options.organizationId.toLowerCase(),
    })}`,
  );
}

function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const plan = validateSandboxPlan(SANDBOX_PLAN);
  assert(options.mode, 'invalid_arguments', 'Choose --dry-run, --apply or --bind-organization');
  requirePlanInputs(options, plan);
  if (options.mode === 'dry-run') {
    preflight(plan, options);
    return;
  }
  assertLinuxOperator();
  if (options.mode === 'apply') {
    return apply(plan, options);
  }
  if (options.mode === 'bind-organization') {
    return bindOrganization(plan, options);
  }
  refuse('invalid_arguments', `Unsupported mode ${options.mode}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  Promise.resolve(main()).catch((error) => {
    process.stderr.write(
      'Sandbox provisioning refused or failed; inspect protected operator logs.\n',
    );
    process.stderr.write(
      `${error instanceof SandboxProvisioningRefusal ? error.code : 'sandbox_operation_failed'}\n`,
    );
    process.exitCode = 1;
  });
}

export { assertPm2Boundary, parseArguments, parseSecrets, validateSource };
