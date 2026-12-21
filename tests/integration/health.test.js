import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { AppError } from '../../server/lib/errors.js';
import { errorHandler } from '../../server/middleware/error-handler.js';
import { securityHeaders } from '../../server/middleware/security-headers.js';

const app = createApp();

function createMockResponse() {
  const headers = new Map();
  return {
    headers,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value);
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

describe('GET /api/health', () => {
  it('reports API and database health with security headers and request id', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', db: 'up' });
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(response.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(response.headers['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(response.headers['x-request-id']).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(response.headers['strict-transport-security']).toBeUndefined();
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('echoes a valid request id and replaces invalid ones', async () => {
    const valid = 'client-request_12345678';
    const echoed = await request(app).get('/api/health').set('X-Request-Id', valid);
    expect(echoed.headers['x-request-id']).toBe(valid);

    for (const bad of ['short', 'has spaces in it', 'bad!chars!here']) {
      const replaced = await request(app).get('/api/health').set('X-Request-Id', bad);
      expect(replaced.headers['x-request-id']).toMatch(/^req_/);
      expect(replaced.headers['x-request-id']).not.toBe(bad);
    }
  });

  it('returns HSTS only in production', () => {
    const res = createMockResponse();
    securityHeaders({ NODE_ENV: 'production' })(
      { path: '/api/health' },
      res,
      () => {},
    );
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');

    const devRes = createMockResponse();
    securityHeaders({ NODE_ENV: 'development' })(
      { path: '/api/health' },
      devRes,
      () => {},
    );
    expect(devRes.headers.get('strict-transport-security')).toBeUndefined();
  });
});

describe('API error handling and not-found', () => {
  it('returns the standard 404 envelope for unknown API routes', async () => {
    const response = await request(app).get('/api/does-not-exist');
    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'The requested resource was not found.',
    });
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(Object.keys(response.body)).toEqual(['error']);
  });

  it('returns a JSON 404 for non-API unknown routes', async () => {
    const response = await request(app).get('/definitely-not-here');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('handles malformed JSON as a 400 without leaking internals', async () => {
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', 'http://localhost:5173')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
    expect(response.body.error.message).toBe('The request body is not valid JSON.');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(JSON.stringify(response.body)).not.toMatch(/stack|at |SyntaxError|node_modules/i);
  });

  it('rejects oversized JSON bodies with 413', async () => {
    const huge = JSON.stringify({ padding: 'x'.repeat(1_100_000) });
    const response = await request(app)
      .post('/api/unknown')
      .set('Origin', 'http://localhost:5173')
      .set('Content-Type', 'application/json')
      .send(huge);
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('passes typed AppError status, code, message and details through', () => {
    const res = createMockResponse();
    errorHandler(new AppError(409, 'VERSION_CONFLICT', 'Refresh and try again.', [{ field: 'expectedVersion', message: 'Stale' }]), {
      requestId: 'req_test',
      method: 'PATCH',
      path: '/api/example',
    }, res, () => {});
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      error: {
        code: 'VERSION_CONFLICT',
        message: 'Refresh and try again.',
        requestId: 'req_test',
        details: [{ field: 'expectedVersion', message: 'Stale' }],
      },
    });
  });

  it('hides unexpected errors behind a generic 500 envelope with request id', () => {
    const res = createMockResponse();
    errorHandler(new Error('Sensitive SQL fragment should not leak'), {
      requestId: 'req_unexpected',
      method: 'GET',
      path: '/api/example',
    }, res, () => {});
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong. Please try again.',
        requestId: 'req_unexpected',
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('Sensitive SQL');
  });
});

describe('CORS allowlist', () => {
  it('allows configured origins with credentials', async () => {
    const response = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers.vary).toContain('Origin');
  });

  it('does not echo untrusted origins on simple requests', async () => {
    const response = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('answers preflight requests for allowed origins only', async () => {
    const allowed = await request(app)
      .options('/api/me')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type');
    expect(allowed.status).toBe(204);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-methods']).toContain('POST');
    expect(allowed.headers['access-control-allow-headers']).toContain('Content-Type');
    expect(allowed.headers['access-control-max-age']).toBe('600');

    const denied = await request(app)
      .options('/api/me')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(denied.status).toBe(403);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    expect(denied.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });
});

describe('origin guard for unsafe API methods', () => {
  it('rejects unsafe requests with missing, mismatched or untrusted origin', async () => {
    const missing = await request(app).post('/api/example').send({});
    expect(missing.status).toBe(403);
    expect(missing.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const mismatched = await request(app).post('/api/example').set('Origin', 'https://evil.example').send({});
    expect(mismatched.status).toBe(403);
    expect(mismatched.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const badReferer = await request(app)
      .post('/api/example')
      .set('Referer', 'https://evil.example/form')
      .set('Content-Type', 'application/json')
      .send({});
    expect(badReferer.status).toBe(403);
    expect(badReferer.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('accepts an allowed Referer when Origin is absent', async () => {
    const response = await request(app)
      .post('/api/example')
      .set('Referer', 'http://localhost:5173/appointments')
      .set('Content-Type', 'application/json')
      .send({});
    // Passes originGuard, then JSON parsing, then lands on the 404 handler.
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('requires a JSON content type for JSON body methods', async () => {
    const response = await request(app)
      .post('/api/example')
      .set('Origin', 'http://localhost:5173')
      .set('Content-Type', 'text/plain')
      .send('hello');
    expect(response.status).toBe(415);
    expect(response.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('does not require an origin for safe methods', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
  });
});
