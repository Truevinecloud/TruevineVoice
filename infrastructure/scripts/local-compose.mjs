import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { assertLoopbackBindHost } from './local-network-safety.mjs';

export const REPOSITORY_ROOT = resolve(import.meta.dirname, '../..');
const BASE_COMPOSE_FILE = resolve(REPOSITORY_ROOT, 'docker-compose.yml');
const POSTGRES_BIND_PREFIX = '127.0.0.1:${POSTGRES_PORT:-55432}';
const REDIS_BIND_PREFIX = '127.0.0.1:${REDIS_PORT:-56379}';

function readDotEnvValue(contents, key) {
  for (const line of contents.split(/\r?\n/u)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/u.exec(line);
    if (!match || match[1] !== key) continue;
    const value = match[2] ?? '';
    return /^(['"]).*\1$/u.test(value) ? value.slice(1, -1) : value;
  }
  return undefined;
}

export function projectNameForPath(repositoryRoot = REPOSITORY_ROOT) {
  const canonicalPath = realpathSync(repositoryRoot).toLowerCase();
  const digest = createHash('sha256').update(canonicalPath).digest('hex').slice(0, 12);
  return `truevine-${digest}`;
}

export function localBindHostFromEnv(
  environment = process.env,
  envFile = resolve(REPOSITORY_ROOT, '.env'),
) {
  return localComposeConfig(environment, envFile).bindHost;
}

function localEnvValue(environment, envFileContents, key, fallback) {
  return environment[key]?.trim() || readDotEnvValue(envFileContents, key) || fallback;
}

function assertPort(value, key) {
  if (!/^(?:[1-9]\d{0,4})$/u.test(value) || Number(value) > 65535) {
    throw new Error(`${key} must be a TCP port from 1 to 65535; received ${value}.`);
  }
  return value;
}

export function localComposeConfig(
  environment = process.env,
  envFile = resolve(REPOSITORY_ROOT, '.env'),
) {
  const envFileContents = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const fileValue = existsSync(envFile)
    ? readDotEnvValue(envFileContents, 'LOCAL_BIND_HOST')
    : undefined;
  const bindHost = assertLoopbackBindHost(
    environment.LOCAL_BIND_HOST?.trim() || fileValue || '127.0.0.1',
  );
  return {
    bindHost,
    postgresPort: assertPort(
      localEnvValue(environment, envFileContents, 'POSTGRES_PORT', '55432'),
      'POSTGRES_PORT',
    ),
    redisPort: assertPort(
      localEnvValue(environment, envFileContents, 'REDIS_PORT', '56379'),
      'REDIS_PORT',
    ),
  };
}

export function composeArguments(
  args,
  projectName = projectNameForPath(),
  composeFile = BASE_COMPOSE_FILE,
) {
  return ['compose', '-p', projectName, '-f', composeFile, ...args];
}

export function composeFileContents({ bindHost, postgresPort, redisPort }) {
  const source = readFileSync(BASE_COMPOSE_FILE, 'utf8');
  const postgresCount = source.split(POSTGRES_BIND_PREFIX).length - 1;
  const redisCount = source.split(REDIS_BIND_PREFIX).length - 1;
  if (postgresCount !== 1 || redisCount !== 1) {
    throw new Error('The local Compose bind templates changed; refusing to rewrite them.');
  }
  return source
    .replace(POSTGRES_BIND_PREFIX, `${bindHost}:${postgresPort}`)
    .replace(REDIS_BIND_PREFIX, `${bindHost}:${redisPort}`);
}

function createComposeFile(config) {
  const contents = composeFileContents(config);
  const directory = mkdtempSync(resolve(tmpdir(), 'truevine-compose-'));
  const file = resolve(directory, 'docker-compose.yml');
  writeFileSync(file, contents);
  return { directory, file };
}

export async function runCompose(args, options = {}) {
  const config = localComposeConfig(options.environment ?? process.env, options.envFile);
  const generated = createComposeFile(config);
  const environment = options.environment ?? process.env;
  try {
    const child = spawn(
      'docker',
      composeArguments(args, options.projectName, generated.file),
      {
        cwd: REPOSITORY_ROOT,
        env: environment,
        stdio: 'inherit',
      },
    );
    return await new Promise((resolveExit) => {
      child.once('error', (error) => {
        process.stderr.write(`Unable to run Docker Compose: ${error.message}\n`);
        resolveExit(1);
      });
      child.once('exit', (code) => resolveExit(code ?? 1));
    });
  } finally {
    rmSync(generated.directory, { recursive: true, force: true });
  }
}

const invokedPath = process.argv[1];
if (
  invokedPath &&
  realpathSync(invokedPath) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = await runCompose(process.argv.slice(2));
}
