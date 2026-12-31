import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import handler from '../../api/[...path].js';
import {
  SHELL_HSTS,
  SHELL_ROUTE_SOURCES,
  shellSecurityHeaders,
} from '../../config/shell-security-headers.js';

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

  it('mirrors shell security headers on HTML routes without shadowing /api', () => {
    const vercel = JSON.parse(fs.readFileSync(path.resolve('vercel.json'), 'utf8'));
    const expected = [
      ...Object.entries(shellSecurityHeaders()).map(([key, value]) => ({ key, value })),
      { key: 'Strict-Transport-Security', value: SHELL_HSTS },
    ];
    expect(Array.isArray(vercel.headers)).toBe(true);
    expect(vercel.headers.map((rule) => rule.source)).toEqual([...SHELL_ROUTE_SOURCES]);
    for (const rule of vercel.headers) {
      expect(rule.source.startsWith('/api')).toBe(false);
      expect(rule.headers).toEqual(expected);
    }
    // Rewrites still send non-API paths to index.html, but no catch-all header
    // rule may attach the shell CSP to API function responses.
    expect(vercel.rewrites).toEqual([{ source: '/(.*)', destination: '/index.html' }]);
    expect(vercel.headers.some((rule) => rule.source === '/(.*)')).toBe(false);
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
