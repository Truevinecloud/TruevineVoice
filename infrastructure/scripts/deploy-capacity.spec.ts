import { describe, expect, it, vi } from 'vitest';
import {
  assertCapacity,
  capacityConfig,
  evaluateCapacity,
  measureCapacity,
  parseDiskUsage,
  parseInodeUsage,
  parseMemoryUsage,
} from './deploy-capacity.mjs';

const config = capacityConfig({
  minFreeBytes: 100,
  minFreeInodes: 10,
  minAvailableMemoryBytes: 100,
  minAvailableSwapBytes: 0,
  estimatedDependencyBytes: 20,
  estimatedBuildBytes: 30,
  estimatedTemporaryBytes: 10,
  estimatedDependencyInodes: 20,
  estimatedBuildInodes: 10,
});

const healthyMeasurements = {
  totalBytes: 10_000,
  availableBytes: 1_000,
  utilizationPercent: 50,
  totalInodes: 10_000,
  availableInodes: 1_000,
  availableMemoryBytes: 1_000,
  availableSwapBytes: 1_000,
  stagingBytes: 100,
  activeReleaseBytes: 100,
};

describe('deployment capacity configuration', () => {
  it('uses the documented protective defaults', () => {
    const defaults = capacityConfig({}, {});
    expect(defaults.minFreeBytes).toBe(10 * 1024 ** 3);
    expect(defaults.minFreeInodes).toBe(250_000);
    expect(defaults.minAvailableMemoryBytes).toBe(2 * 1024 ** 3);
    expect(defaults.warningPercent).toBe(75);
    expect(defaults.elevatedPercent).toBe(85);
    expect(defaults.criticalPercent).toBe(90);
  });

  it('accepts configurable size suffixes and rejects invalid threshold ordering', () => {
    expect(
      capacityConfig({
        minFreeBytes: '10GiB',
        minAvailableMemoryBytes: '2GiB',
        warningPercent: 75,
        elevatedPercent: 85,
        criticalPercent: 90,
      }).minFreeBytes,
    ).toBe(10 * 1024 ** 3);
    expect(() =>
      capacityConfig({ warningPercent: 90, elevatedPercent: 85, criticalPercent: 95 }),
    ).toThrow('strictly ordered');
    expect(() => capacityConfig({ minFreeBytes: 'not-a-size' })).toThrow();
  });
});

describe('deployment capacity parsing', () => {
  it('parses filesystem, inode and available-memory measurements', () => {
    expect(parseDiskUsage('Filesystem 1024-blocks Used Available Use% Mounted\n/dev/sda 1000 500 500 50% /var')).toEqual({
      totalBytes: 1_024_000,
      availableBytes: 512_000,
      utilizationPercent: 50,
    });
    expect(parseInodeUsage('Filesystem Inodes IUsed IFree IUse% Mounted\n/dev/sda 10000 5000 5000 50% /var')).toEqual({
      total: 10_000,
      available: 5_000,
    });
    expect(
      parseMemoryUsage(
        '              total        used        free      shared  buff/cache   available\n' +
          'Mem:        8000000     3000000     1000000      100000     4000000     5000000\n' +
          'Swap:       2000000      500000     1500000',
      ),
    ).toEqual({ availableBytes: 5_000_000, swapAvailableBytes: 1_500_000 });
  });

  it('fails closed when filesystem measurement fails', () => {
    expect(() =>
      measureCapacity('/var/www/TruevineVoice', {
        execute: () => {
          throw new Error('df unavailable');
        },
      }),
    ).toThrow('Capacity measurement failed');
  });
});

describe('deployment capacity evaluation', () => {
  it('passes when all disk, inode and resource reserves are available', () => {
    const report = evaluateCapacity({
      phase: 'before-build',
      measurements: healthyMeasurements,
      config,
    });
    expect(report.result).toBe('PASS');
    expect(report.warning).toBeNull();
  });

  it('blocks insufficient disk without changing deployment state', () => {
    const report = evaluateCapacity({
      phase: 'before-transfer',
      archiveBytes: 900,
      measurements: { ...healthyMeasurements, availableBytes: 500 },
      config,
    });
    expect(report.result).toBe('BLOCKED');
    expect(report.failures.join(' ')).toContain('available disk');
  });

  it('blocks insufficient inodes', () => {
    const report = evaluateCapacity({
      phase: 'before-install',
      measurements: { ...healthyMeasurements, availableInodes: 20 },
      config,
    });
    expect(report.result).toBe('BLOCKED');
    expect(report.failures.join(' ')).toContain('available inodes');
  });

  it('blocks insufficient available memory and swap', () => {
    const report = evaluateCapacity({
      phase: 'before-build',
      measurements: {
        ...healthyMeasurements,
        availableMemoryBytes: 99,
        availableSwapBytes: 0,
      },
      config: { ...config, minAvailableSwapBytes: 1 },
    });
    expect(report.result).toBe('BLOCKED');
    expect(report.failures.join(' ')).toContain('available memory');
    expect(report.failures.join(' ')).toContain('available swap');
  });

  it('reports warning levels separately from hard capacity blocking', () => {
    const report = evaluateCapacity({
      phase: 'before-migration',
      measurements: { ...healthyMeasurements, utilizationPercent: 85 },
      config,
    });
    expect(report.result).toBe('PASS');
    expect(report.warning).toBe('elevated');
  });

  it('rechecks deterioration between deployment stages', () => {
    const later = evaluateCapacity({
      phase: 'before-build',
      measurements: { ...healthyMeasurements, availableBytes: 130 },
      config,
    });
    expect(later.result).toBe('BLOCKED');
  });

  it('emits a structured report and blocks before any caller activation action', () => {
    const log = vi.fn();
    expect(() =>
      assertCapacity({
        phase: 'before-migration',
        filesystemPath: '/var/www/TruevineVoice',
        config: { ...config, minFreeBytes: 2_000 },
        execute: (command) => {
          if (command === 'df') return 'Filesystem 1024-blocks Used Available Use% Mounted\n/dev/sda 1000 999 1 90% /var';
          if (command === 'free') {
            return (
              '              total used free shared buff/cache available\n' +
              'Mem: 8000 1000 1000 0 6000 7000\n' +
              'Swap: 1000 0 1000'
            );
          }
          return '100\t/var/www/TruevineVoice';
        },
        log,
      }),
    ).toThrow('capacity preflight blocked');
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0][0]).toContain('DEPLOYMENT_CAPACITY_REPORT');
  });
});
