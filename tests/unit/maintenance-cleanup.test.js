import { describe, expect, it } from 'vitest';
import {
  cleanupOptionsSchema,
  maintenanceUsage,
  parseMaintenanceArgs,
} from '../../server/lib/maintenance-cleanup.js';

describe('maintenance cleanup CLI parsing', () => {
  it('applies defaults when no options are supplied', () => {
    expect(parseMaintenanceArgs([])).toEqual({
      dryRun: false,
      pendingWindowHours: 24,
      idempotencyRetentionHours: 24,
      batchSize: 100,
      maxBatches: 20,
    });
  });

  it('parses dry-run, window, and batch bounds in both value forms', () => {
    expect(
      parseMaintenanceArgs([
        '--dry-run',
        '--pending-hours=48',
        '--idempotency-hours',
        '72',
        '--batch-size=250',
        '--max-batches',
        '5',
      ]),
    ).toEqual({
      dryRun: true,
      pendingWindowHours: 48,
      idempotencyRetentionHours: 72,
      batchSize: 250,
      maxBatches: 5,
    });
  });

  it('rejects unknown options, missing values, non-digits, and out-of-range bounds', () => {
    expect(() => parseMaintenanceArgs(['--bogus'])).toThrow('Unknown option: --bogus');
    expect(() => parseMaintenanceArgs(['--pending-hours'])).toThrow('Missing value for --pending-hours');
    expect(() => parseMaintenanceArgs(['--batch-size=abc'])).toThrow('Invalid value for --batch-size: abc');
    expect(() => parseMaintenanceArgs(['--pending-hours=0'])).toThrow('pendingWindowHours');
    expect(() => parseMaintenanceArgs(['--idempotency-hours=9000'])).toThrow('idempotencyRetentionHours');
    expect(() => parseMaintenanceArgs(['--batch-size=501'])).toThrow('batchSize');
    expect(() => parseMaintenanceArgs(['--max-batches=1001'])).toThrow('maxBatches');
  });

  it('validates library options strictly', () => {
    expect(() => cleanupOptionsSchema.parse({ batchSize: 1.5 })).toThrow();
    expect(() => cleanupOptionsSchema.parse({ unexpected: true })).toThrow();
    const parsed = cleanupOptionsSchema.parse({ now: new Date('2026-12-31T00:00:00.000Z') });
    expect(parsed.dryRun).toBe(false);
    expect(parsed.batchSize).toBe(100);
    expect(maintenanceUsage()).toContain('--dry-run');
    expect(maintenanceUsage()).toContain('--pending-hours');
  });
});
