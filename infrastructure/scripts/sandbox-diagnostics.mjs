/**
 * Read-only diagnostics for the native sandbox target.
 *
 * Output is deliberately an allowlisted report. In particular, this command
 * never prints `.env`, PM2 environment dumps, connection strings, Redis
 * configuration, command stderr or provider credentials.
 */

import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

import { SANDBOX_PLAN, validateSandboxPlan } from './sandbox-provision.mjs';

function run(command, args = [], options = {}) {
  try {
    return {
      ok: true,
      stdout: execFileSync(command, args, {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: options.timeout ?? 15_000,
        env: options.env ?? process.env,
      }),
    };
  } catch {
    return { ok: false, stdout: '' };
  }
}

function sudo(args, options = {}) {
  return run('sudo', ['-n', ...args], options);
}

function lastDataLine(text) {
  return text.trim().split(/\r?\n/).filter(Boolean).at(-1)?.trim().split(/\s+/);
}

function filesystemReport() {
  const disk = lastDataLine(run('df', ['-Pk', SANDBOX_PLAN.root]).stdout);
  const inodes = lastDataLine(run('df', ['-Pi', SANDBOX_PLAN.root]).stdout);
  const memory = run('free', ['-b'])
    .stdout.split(/\r?\n/)
    .find((line) => /^Mem:\s/.test(line))
    ?.trim()
    .split(/\s+/);
  return {
    disk: {
      totalBytes: Number(disk?.[1]) * 1024 || null,
      availableBytes: Number(disk?.[3]) * 1024 || null,
      utilizationPercent: Number.parseInt(disk?.[4] ?? '', 10) || null,
    },
    inodes: {
      total: Number(inodes?.[1]) || null,
      available: Number(inodes?.[3]) || null,
    },
    memory: {
      availableBytes: Number(memory?.[6]) || null,
    },
  };
}

function processReport() {
  const result = run('pm2', ['jlist']);
  if (!result.ok) return { available: false, processes: [] };
  try {
    const entries = JSON.parse(result.stdout);
    return {
      available: true,
      processes: entries
        .filter((entry) => SANDBOX_PLAN.processNames.includes(entry.name))
        .map((entry) => ({
          name: entry.name,
          status: entry.pm2_env?.status ?? 'unknown',
          cwd: typeof entry.pm2_env?.pm_cwd === 'string' ? entry.pm2_env.pm_cwd : null,
          version:
            typeof entry.pm2_env?.APP_VERSION === 'string' ? entry.pm2_env.APP_VERSION : null,
        })),
    };
  } catch {
    return { available: false, processes: [] };
  }
}

function databaseReport() {
  const result = sudo([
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
    `SELECT current_database(), EXISTS (SELECT 1 FROM pg_database WHERE datname = '${SANDBOX_PLAN.databaseName}'), COALESCE((SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = '${SANDBOX_PLAN.databaseName}'), '')`,
  ]);
  const fields = result.stdout.trim().split('\t');
  return {
    administratorReachable: result.ok && fields[0] === 'postgres',
    sandboxDatabasePresent: fields[1] === 't',
    sandboxOwner: fields[2] || null,
    expectedDatabase: SANDBOX_PLAN.databaseName,
    expectedRole: SANDBOX_PLAN.databaseRole,
  };
}

function redisReport() {
  const secret = sudo(['cat', SANDBOX_PLAN.secretFile]);
  let password;
  if (secret.ok) {
    try {
      password = parseEnv(secret.stdout).SANDBOX_REDIS_PASSWORD;
    } catch {
      password = undefined;
    }
  }
  const ping = password
    ? run(
        'redis-cli',
        ['-h', SANDBOX_PLAN.redisHost, '-p', String(SANDBOX_PLAN.redisPort), 'ping'],
        {
          env: { ...process.env, REDISCLI_AUTH: password },
        },
      )
    : { ok: false, stdout: '' };
  const service = sudo(['systemctl', 'is-active', '--quiet', SANDBOX_PLAN.redisService]);
  return {
    serviceActive: service.ok,
    ping: ping.ok && ping.stdout.trim() === 'PONG',
    host: SANDBOX_PLAN.redisHost,
    port: SANDBOX_PLAN.redisPort,
    service: SANDBOX_PLAN.redisService,
  };
}

function networkReport() {
  const listening = run('ss', ['-Hln']).stdout;
  const ports = [
    SANDBOX_PLAN.webPort,
    SANDBOX_PLAN.apiPort,
    SANDBOX_PLAN.adminPort,
    SANDBOX_PLAN.redisPort,
  ];
  return Object.fromEntries(
    ports.map((port) => [
      String(port),
      listening.split(/\r?\n/).some((line) => new RegExp(`(?:^|:)${port}\\s`).test(line)),
    ]),
  );
}

async function publicReport() {
  const checks = [];
  for (const [name, url] of [
    ['customerHealth', `${SANDBOX_PLAN.publicOrigin}/health`],
    ['admin', `${SANDBOX_PLAN.adminOrigin}/admin`],
  ]) {
    try {
      const response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
      checks.push({
        name,
        url,
        status: response.status,
        // The diagnostics command runs on the VPS, which is intentionally not
        // in the restricted admin allowlist. A 403 proves the boundary is
        // active; an allowlisted operator may instead observe 200.
        ok: name === 'admin' ? [200, 403].includes(response.status) : response.status === 200,
      });
    } catch {
      checks.push({ name, url, status: null, ok: false });
    }
  }
  const dns = run('getent', ['ahostsv4', 'sandbox.voice.truevinecloud.online']);
  checks.push({
    name: 'customerDns',
    url: SANDBOX_PLAN.publicOrigin,
    status: null,
    ok: dns.ok && dns.stdout.includes(SANDBOX_PLAN.targetHost),
  });
  return checks;
}

async function main() {
  validateSandboxPlan(SANDBOX_PLAN);
  const nginx = sudo(['nginx', '-t'], { timeout: 30_000 });
  const report = {
    environment: SANDBOX_PLAN.environment,
    targetHost: SANDBOX_PLAN.targetHost,
    filesystem: filesystemReport(),
    processes: processReport(),
    network: networkReport(),
    database: databaseReport(),
    redis: redisReport(),
    nginxConfigValid: nginx.ok,
    public: await publicReport(),
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (process.argv.includes('--strict')) {
    const healthy =
      report.nginxConfigValid &&
      report.database.administratorReachable &&
      report.database.sandboxDatabasePresent &&
      report.database.sandboxOwner === SANDBOX_PLAN.databaseRole &&
      report.redis.serviceActive &&
      report.redis.ping &&
      report.public.every((check) => check.ok);
    if (!healthy) process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    process.stderr.write('Sandbox diagnostics failed without printing protected command output.\n');
    process.exitCode = 1;
  });
}
