import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildMarkers,
  findFindingsInContent,
  scanDirectory,
} from '../../scripts/check-client-bundle.js';

describe('client bundle secret scan', () => {
  it('flags server-only env names but allows VITE_ public variables', () => {
    const markers = buildMarkers({ VITE_SUPABASE_URL: 'https://public.supabase.co' });
    const publicChunk = [
      'const url = "https://public.supabase.co";',
      'const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;',
      'const name = "VITE_SUPABASE_URL";',
    ].join('\n');
    expect(findFindingsInContent(publicChunk, markers)).toEqual([]);
  });

  it('flags direct server env names even when prefixed with VITE_', () => {
    const markers = buildMarkers({});
    const findings = findFindingsInContent('const leaked = "VITE_SUPABASE_SECRET_KEY";', markers);
    expect(findings).toEqual([
      expect.objectContaining({ kind: 'name', key: 'SUPABASE_SECRET_KEY' }),
    ]);
  });

  it('flags secret values unless they intentionally equal a public VITE_ value', () => {
    const sharedValue = 'local-placeholder-not-a-real-key';
    const markers = buildMarkers({
      VITE_SUPABASE_PUBLISHABLE_KEY: sharedValue,
      SUPABASE_SECRET_KEY: sharedValue,
      DATABASE_URL: 'postgresql://postgres:supersecret@db.example.com:5432/opdflow',
    });
    expect(markers.find((marker) => marker.kind === 'value' && marker.key === 'SUPABASE_SECRET_KEY')).toBeUndefined();

    const findings = findFindingsInContent(
      'const db = "postgresql://postgres:supersecret@db.example.com:5432/opdflow";',
      markers,
    );
    expect(findings).toEqual([expect.objectContaining({ kind: 'value', key: 'DATABASE_URL' })]);
    expect(findings[0].detail).not.toContain('supersecret@');
  });

  it('scans nested text files, skips binary assets, and reports relative paths', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'opdflow-bundle-scan-'));
    try {
      await fs.mkdir(path.join(tempDir, 'assets'), { recursive: true });
      await fs.writeFile(path.join(tempDir, 'index.html'), '<script src="/assets/app.js"></script>');
      await fs.writeFile(
        path.join(tempDir, 'assets', 'app.js'),
        'const config = { secret: "top-secret-auth-value-0123456789" };',
      );
      await fs.writeFile(path.join(tempDir, 'assets', 'logo.png'), 'BETTER_AUTH_SECRET binary placeholder');

      const markers = buildMarkers({ BETTER_AUTH_SECRET: 'top-secret-auth-value-0123456789' });
      const result = await scanDirectory(tempDir, markers);
      expect(result.filesScanned).toBe(2);
      expect(result.findings).toEqual([
        expect.objectContaining({
          file: path.join('assets', 'app.js'),
          kind: 'value',
          key: 'BETTER_AUTH_SECRET',
        }),
      ]);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('fails clearly when the dist directory is missing', async () => {
    await expect(scanDirectory('/tmp/opdflow-does-not-exist', buildMarkers({}))).rejects.toThrow(
      /Run "npm run build" first/,
    );
  });
});
