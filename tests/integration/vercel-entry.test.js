import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import handler from '../../api/[...path].js';

describe('Vercel single-function entry', () => {
  it('is the only API function in the repository', () => {
    const apiDir = path.resolve('api');
    expect(fs.readdirSync(apiDir)).toEqual(['[...path].js']);
    const vercel = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
    expect(Object.keys(vercel.functions)).toEqual(['api/[...path].js']);
    expect(vercel.functions['api/[...path].js'].runtime).toBe('nodejs24.x');
    expect(vercel.functions['api/[...path].js'].includeFiles).toBe('certs/**');
    expect(fs.existsSync(path.resolve('certs/supabase-root-2021.crt'))).toBe(true);
  });

  it('serves /api/health through the exported handler', async () => {
    const response = await request(handler).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('normalizes a stripped /api prefix for function-local routing', async () => {
    const response = await request(handler).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('preserves the standard error envelope through the handler', async () => {
    const response = await request(handler).get('/api/nope');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });
});
