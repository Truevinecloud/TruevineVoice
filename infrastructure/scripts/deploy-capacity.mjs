import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

export const GIB = 1024 ** 3;
export const MIB = 1024 ** 2;

const DEFAULTS = Object.freeze({
  minFreeBytes: 10 * GIB,
  minFreeInodes: 250_000,
  minAvailableMemoryBytes: 2 * GIB,
  minAvailableSwapBytes: 0,
  estimatedDependencyBytes: 4 * GIB,
  estimatedBuildBytes: 2 * GIB,
  estimatedTemporaryBytes: 2 * GIB,
  estimatedDependencyInodes: 250_000,
  estimatedBuildInodes: 100_000,
  warningPercent: 75,
  elevatedPercent: 85,
  criticalPercent: 90,
});

const BYTE_UNITS = new Map([
  ['B', 1],
  ['KIB', 1024],
  ['MIB', MIB],
  ['GIB', GIB],
  ['TIB', 1024 ** 4],
]);

function parseSize(value, name) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`${name} must be a non-negative integer byte count`);
    }
    return value;
  }
  if (typeof value !== 'string' || !/^\d+(?:B|KiB|MiB|GiB|TiB)?$/i.test(value)) {
    throw new Error(`${name} must be an integer byte count or size such as 10GiB`);
  }
  const match = value.match(/^(\d+)(B|KiB|MiB|GiB|TiB)?$/i);
  const result = Number(match[1]) * (BYTE_UNITS.get((match[2] ?? 'B').toUpperCase()) ?? 1);
  if (!Number.isSafeInteger(result)) throw new Error(`${name} is too large`);
  return result;
}

function parseInteger(value, name) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  throw new Error(`${name} must be a non-negative integer`);
}

function parsePercent(value, name) {
  const result = parseInteger(value, name);
  if (result > 100) throw new Error(`${name} must be between 0 and 100`);
  return result;
}

function envOrValue(env, envName, value) {
  return env[envName] ?? value;
}

/**
 * Capacity settings are intentionally non-secret. They can be supplied in the
 * private deployment.json capacity object, with environment variables taking
 * precedence for supervised diagnostics and tests.
 */
export function capacityConfig(overrides = {}, env = process.env) {
  const source = { ...DEFAULTS, ...overrides };
  const config = {
    minFreeBytes: parseSize(
      envOrValue(env, 'DEPLOY_MIN_FREE_BYTES', source.minFreeBytes),
      'minFreeBytes',
    ),
    minFreeInodes: parseInteger(
      envOrValue(env, 'DEPLOY_MIN_FREE_INODES', source.minFreeInodes),
      'minFreeInodes',
    ),
    minAvailableMemoryBytes: parseSize(
      envOrValue(env, 'DEPLOY_MIN_AVAILABLE_MEMORY_BYTES', source.minAvailableMemoryBytes),
      'minAvailableMemoryBytes',
    ),
    minAvailableSwapBytes: parseSize(
      envOrValue(env, 'DEPLOY_MIN_AVAILABLE_SWAP_BYTES', source.minAvailableSwapBytes),
      'minAvailableSwapBytes',
    ),
    estimatedDependencyBytes: parseSize(
      envOrValue(env, 'DEPLOY_ESTIMATED_DEPENDENCY_BYTES', source.estimatedDependencyBytes),
      'estimatedDependencyBytes',
    ),
    estimatedBuildBytes: parseSize(
      envOrValue(env, 'DEPLOY_ESTIMATED_BUILD_BYTES', source.estimatedBuildBytes),
      'estimatedBuildBytes',
    ),
    estimatedTemporaryBytes: parseSize(
      envOrValue(env, 'DEPLOY_ESTIMATED_TEMPORARY_BYTES', source.estimatedTemporaryBytes),
      'estimatedTemporaryBytes',
    ),
    estimatedDependencyInodes: parseInteger(
      envOrValue(env, 'DEPLOY_ESTIMATED_DEPENDENCY_INODES', source.estimatedDependencyInodes),
      'estimatedDependencyInodes',
    ),
    estimatedBuildInodes: parseInteger(
      envOrValue(env, 'DEPLOY_ESTIMATED_BUILD_INODES', source.estimatedBuildInodes),
      'estimatedBuildInodes',
    ),
    warningPercent: parsePercent(
      envOrValue(env, 'DEPLOY_DISK_WARNING_PERCENT', source.warningPercent),
      'warningPercent',
    ),
    elevatedPercent: parsePercent(
      envOrValue(env, 'DEPLOY_DISK_ELEVATED_PERCENT', source.elevatedPercent),
      'elevatedPercent',
    ),
    criticalPercent: parsePercent(
      envOrValue(env, 'DEPLOY_DISK_CRITICAL_PERCENT', source.criticalPercent),
      'criticalPercent',
    ),
  };
  if (
    config.warningPercent >= config.elevatedPercent ||
    config.elevatedPercent >= config.criticalPercent
  ) {
    throw new Error('Disk warning thresholds must be strictly ordered: warning < elevated < critical');
  }
  return config;
}

export function loadCapacityConfig(root, env = process.env) {
  let overrides = {};
  const deploymentFile = `${root}/deployment.json`;
  if (existsSync(deploymentFile)) {
    try {
      const parsed = JSON.parse(readFileSync(deploymentFile, 'utf8'));
      if (parsed.capacity !== undefined) {
        if (!parsed.capacity || typeof parsed.capacity !== 'object') {
          throw new Error('deployment.json capacity must be an object');
        }
        overrides = parsed.capacity;
      }
    } catch (error) {
      throw new Error(`Unable to read deployment capacity configuration: ${error.message}`, {
        cause: error,
      });
    }
  }
  return capacityConfig(overrides, env);
}

function lastDataLine(output, name) {
  const lines = String(output)
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  if (lines.length < 2) throw new Error(`Unable to parse ${name} output`);
  return lines.at(-1).trim().split(/\s+/);
}

export function parseDiskUsage(output) {
  const fields = lastDataLine(output, 'df');
  if (fields.length < 5) throw new Error('Unable to parse filesystem disk usage');
  const totalBlocks = Number(fields[1]);
  const availableBlocks = Number(fields[3]);
  if (![totalBlocks, availableBlocks].every(Number.isSafeInteger)) {
    throw new Error('Filesystem disk usage is not numeric');
  }
  const utilization = Number(fields[4].replace('%', ''));
  if (!Number.isInteger(utilization)) throw new Error('Filesystem utilization is not numeric');
  return {
    totalBytes: totalBlocks * 1024,
    availableBytes: availableBlocks * 1024,
    utilizationPercent: utilization,
  };
}

export function parseInodeUsage(output) {
  const fields = lastDataLine(output, 'df inode');
  if (fields.length < 5) throw new Error('Unable to parse filesystem inode usage');
  const total = Number(fields[1]);
  const available = Number(fields[3]);
  if (![total, available].every(Number.isSafeInteger)) {
    throw new Error('Filesystem inode usage is not numeric');
  }
  return { total, available };
}

export function parseMemoryUsage(output) {
  const lines = String(output)
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  const memory = lines.find((line) => /^Mem:\s/.test(line))?.trim().split(/\s+/);
  const swap = lines.find((line) => /^Swap:\s/.test(line))?.trim().split(/\s+/);
  if (!memory || memory.length < 7 || !swap || swap.length < 4) {
    throw new Error('Unable to parse free memory output');
  }
  const availableBytes = Number(memory[6]);
  const swapAvailableBytes = Number(swap[3]);
  if (![availableBytes, swapAvailableBytes].every(Number.isSafeInteger)) {
    throw new Error('Memory availability is not numeric');
  }
  return { availableBytes, swapAvailableBytes };
}

function commandRunner(command, args) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function directoryBytes(path, execute) {
  if (!path || !existsSync(path)) return 0;
  const fields = String(execute('du', ['-skL', path])).trim().split(/\s+/);
  const kibibytes = Number(fields[0]);
  if (!Number.isSafeInteger(kibibytes)) throw new Error('Unable to parse directory size');
  return kibibytes * 1024;
}

export function measureCapacity(filesystemPath, { stagingPath, activeReleasePath, execute = commandRunner } = {}) {
  try {
    const disk = parseDiskUsage(execute('df', ['-Pk', filesystemPath]));
    const inodes = parseInodeUsage(execute('df', ['-Pi', filesystemPath]));
    const memory = parseMemoryUsage(execute('free', ['-b']));
    return {
      ...disk,
      availableInodes: inodes.available,
      totalInodes: inodes.total,
      availableMemoryBytes: memory.availableBytes,
      availableSwapBytes: memory.swapAvailableBytes,
      stagingBytes: directoryBytes(stagingPath, execute),
      activeReleaseBytes: directoryBytes(activeReleasePath, execute),
    };
  } catch (error) {
    throw new Error(`Capacity measurement failed: ${error.message}`, { cause: error });
  }
}

const PHASES = Object.freeze({
  'before-transfer': { dependencyBytes: true, buildBytes: true, temporaryBytes: true, dependencyInodes: true, buildInodes: true },
  'before-install': { dependencyBytes: true, buildBytes: true, temporaryBytes: true, dependencyInodes: true, buildInodes: true },
  'before-build': { dependencyBytes: false, buildBytes: true, temporaryBytes: true, dependencyInodes: false, buildInodes: true },
  'before-migration': { dependencyBytes: false, buildBytes: false, temporaryBytes: true, dependencyInodes: false, buildInodes: false },
  'before-activation': { dependencyBytes: false, buildBytes: false, temporaryBytes: true, dependencyInodes: false, buildInodes: false },
});

export function estimateCapacityRequirements({ phase, config, archiveBytes = 0 }) {
  const stage = PHASES[phase];
  if (!stage) throw new Error(`Unknown deployment capacity phase: ${phase}`);
  if (!Number.isSafeInteger(archiveBytes) || archiveBytes < 0) {
    throw new Error('archiveBytes must be a non-negative integer');
  }
  const estimatedAdditionalBytes =
    (phase === 'before-transfer' ? archiveBytes : 0) +
    (stage.dependencyBytes ? config.estimatedDependencyBytes : 0) +
    (stage.buildBytes ? config.estimatedBuildBytes : 0) +
    (stage.temporaryBytes ? config.estimatedTemporaryBytes : 0);
  const estimatedAdditionalInodes =
    (stage.dependencyInodes ? config.estimatedDependencyInodes : 0) +
    (stage.buildInodes ? config.estimatedBuildInodes : 0);
  return {
    estimatedAdditionalBytes,
    estimatedAdditionalInodes,
    requiredBytes: config.minFreeBytes + estimatedAdditionalBytes,
    requiredInodes: config.minFreeInodes + estimatedAdditionalInodes,
  };
}

export function evaluateCapacity({ phase, measurements, config, archiveBytes = 0 }) {
  const requirements = estimateCapacityRequirements({ phase, config, archiveBytes });
  let warning = null;
  if (measurements.utilizationPercent >= config.criticalPercent) warning = 'critical';
  else if (measurements.utilizationPercent >= config.elevatedPercent) warning = 'elevated';
  else if (measurements.utilizationPercent >= config.warningPercent) warning = 'warning';
  const failures = [];
  if (measurements.availableBytes < requirements.requiredBytes) {
    failures.push(
      `available disk ${measurements.availableBytes} bytes is below required ${requirements.requiredBytes} bytes`,
    );
  }
  if (measurements.availableInodes < requirements.requiredInodes) {
    failures.push(
      `available inodes ${measurements.availableInodes} is below required ${requirements.requiredInodes}`,
    );
  }
  if (measurements.availableMemoryBytes < config.minAvailableMemoryBytes) {
    failures.push(
      `available memory ${measurements.availableMemoryBytes} bytes is below required ${config.minAvailableMemoryBytes} bytes`,
    );
  }
  if (measurements.availableSwapBytes < config.minAvailableSwapBytes) {
    failures.push(
      `available swap ${measurements.availableSwapBytes} bytes is below required ${config.minAvailableSwapBytes} bytes`,
    );
  }
  return {
    result: failures.length === 0 ? 'PASS' : 'BLOCKED',
    phase,
    failures,
    warning,
    measurements,
    ...requirements,
    thresholds: config,
  };
}

export function formatCapacityReport(report) {
  return `DEPLOYMENT_CAPACITY_REPORT ${JSON.stringify(report)}`;
}

export function assertCapacity({
  phase,
  filesystemPath,
  stagingPath,
  activeReleasePath,
  archiveBytes = 0,
  config = loadCapacityConfig(filesystemPath),
  execute = commandRunner,
  log = (line) => process.stdout.write(`${line}\n`),
}) {
  let measurements;
  try {
    measurements = measureCapacity(filesystemPath, {
      stagingPath,
      activeReleasePath,
      execute,
    });
  } catch (error) {
    const requirements = estimateCapacityRequirements({ phase, config, archiveBytes });
    const report = {
      result: 'BLOCKED',
      phase,
      failures: [error.message],
      warning: null,
      measurements: null,
      ...requirements,
      thresholds: config,
    };
    log(formatCapacityReport(report));
    throw error;
  }
  const report = evaluateCapacity({ phase, measurements, config, archiveBytes });
  log(formatCapacityReport(report));
  if (report.result !== 'PASS') {
    throw new Error(
      `Deployment capacity preflight blocked at ${phase}: ${report.failures.join('; ')}`,
    );
  }
  return report;
}

if (process.argv[1]?.endsWith('deploy-capacity.mjs')) {
  const [, , mode, root, archiveText = '0'] = process.argv;
  if (mode !== '--preflight' || !root) {
    throw new Error('Usage: deploy-capacity.mjs --preflight <filesystem-path> [archive-bytes]');
  }
  const archiveBytes = Number(archiveText);
  assertCapacity({
    phase: 'before-transfer',
    filesystemPath: root,
    archiveBytes,
    activeReleasePath: `${root}/current`,
  });
}
