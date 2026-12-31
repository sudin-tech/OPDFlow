import { describe, expect, it } from 'vitest';
import {
  SHELL_HSTS,
  SHELL_ROUTE_SOURCES,
  shellContentSecurityPolicy,
  shellSecurityHeaders,
} from '../../config/shell-security-headers.js';

function directives(policy) {
  return Object.fromEntries(
    policy.split('; ').map((part) => {
      const [name, ...values] = part.split(' ');
      return [name, values.join(' ')];
    }),
  );
}

describe('shell security headers', () => {
  it('applies a strict production CSP that still permits the document viewer and realtime', () => {
    const production = directives(shellContentSecurityPolicy());
    expect(production['script-src']).toBe("'self'");
    expect(production['style-src']).toBe("'self' 'unsafe-inline'");
    expect(production['font-src']).toBe("'self'");
    expect(production['img-src']).toBe("'self' data: blob: https:");
    expect(production['frame-src']).toBe("'self' blob:");
    expect(production['object-src']).toBe("'none'");
    expect(production['base-uri']).toBe("'self'");
    expect(production['form-action']).toBe("'self'");
    expect(production['frame-ancestors']).toBe("'none'");
    expect(production['worker-src']).toBe("'none'");
    expect(production['connect-src']).toContain("'self'");
    expect(production['connect-src']).toContain('https://*.supabase.co');
    expect(production['connect-src']).toContain('wss://*.supabase.co');
    expect(production['connect-src']).toContain('http://127.0.0.1:54321');
    expect(production['connect-src']).toContain('ws://127.0.0.1:54321');
    expect(production['connect-src']).toContain('https://*.r2.cloudflarestorage.com');
    expect(production['connect-src']).not.toContain('ws://127.0.0.1:5173');
  });

  it('relaxes only the dev React-refresh preamble and HMR websocket in dev', () => {
    const dev = directives(shellContentSecurityPolicy({ dev: true }));
    expect(dev['script-src']).toBe("'self' 'unsafe-inline'");
    expect(dev['connect-src']).toContain('ws://127.0.0.1:5173');
    expect(dev['frame-ancestors']).toBe("'none'");
  });

  it('returns the full shell header set with no-store-free static caching', () => {
    const headers = shellSecurityHeaders();
    expect(headers).toMatchObject({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    expect(headers['Content-Security-Policy']).toBe(shellContentSecurityPolicy());
    expect(Object.isFrozen(headers)).toBe(true);
    expect(SHELL_HSTS).toBe('max-age=31536000; includeSubDomains');
    expect(SHELL_ROUTE_SOURCES).toContain('/app/(.*)');
    expect(SHELL_ROUTE_SOURCES).toContain('/display/(.*)');
    expect(SHELL_ROUTE_SOURCES.some((source) => source.includes('api'))).toBe(false);
  });
});
