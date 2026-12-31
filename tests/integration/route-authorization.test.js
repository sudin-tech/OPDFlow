import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { CAPABILITY_ROLES, CLINIC_ROLES, allowedRolesFor, isPlatformCapability } from '../../server/lib/rbac.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { APP_ORIGIN, signInCookie } from '../helpers/auth.js';
import {
  addMembership,
  createClinic,
  createDoctorProfile,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';

const app = createApp();
const PASSWORD = 'TestPassword!2026';

// Public routes intentionally served without a session.
const PUBLIC_ROUTES = new Set([
  'PUT /api/storage/local/upload',
  'GET /api/storage/local/file',
  'GET /api/health',
  'GET /api/public/display/:slug',
  'POST /api/share/resolve',
  'GET /api/invitations/:token',
  'POST /api/invitations/accept',
]);

// Routes that only require a session and validate personal/clinic state inside
// the handler (no clinic capability).
const AUTH_ONLY_ROUTES = new Set([
  'GET /api/me',
  'POST /api/me/active-clinic',
  'GET /api/realtime/token',
]);

function collectRoutes() {
  const routes = [];
  function walk(stack) {
    for (const layer of stack || []) {
      if (layer.route) {
        const methods = Object.keys(layer.route.methods).filter((method) => method !== '_all');
        const middlewares = layer.route.stack || [];
        const rbac = middlewares.map((entry) => entry.handle?.rbac).filter(Boolean);
        const hasAuth = rbac.some((entry) => entry.kind === 'auth');
        for (const method of methods) {
          routes.push({
            method: method.toUpperCase(),
            path: layer.route.path.startsWith('/api/') ? layer.route.path : `/api${layer.route.path}`,
            hasAuth,
            rbac,
          });
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        walk(layer.handle.stack);
      }
    }
  }
  walk(app.router.stack);
  const unique = new Map();
  for (const route of routes) {
    if (route.path.startsWith('/api/auth/')) continue;
    unique.set(`${route.method} ${route.path}`, route);
  }
  return [...unique.values()];
}

const routes = collectRoutes();
const protectedRoutes = routes.filter((route) => !PUBLIC_ROUTES.has(`${route.method} ${route.path}`));

function requestFor(route, cookie) {
  const path = route.path.replace(/:([A-Za-z0-9_]+)/g, '00000000-0000-4000-8000-000000000000');
  let req = request(app)[route.method.toLowerCase()](path);
  if (cookie) req = req.set('Cookie', cookie);
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(route.method)) {
    req = req.set('Origin', APP_ORIGIN);
  }
  if (['POST', 'PUT', 'PATCH'].includes(route.method)) {
    req = req.send({});
  }
  return req;
}

describe('route authorization matrix', () => {
  let cookies;

  beforeAll(async () => {
    await resetDatabase();
    resetRateLimitsForTests();

    const clinic = await createClinic({ slug: 'route-matrix-active', name: 'Route Matrix Active' });
    const suspendedClinic = await createClinic({
      slug: 'route-matrix-suspended',
      name: 'Route Matrix Suspended',
      status: 'SUSPENDED',
    });

    async function member({ email, role, clinicId, status = 'ACTIVE', doctor = false, platformRole = null }) {
      const user = await createUser({ email, name: `Matrix ${role}`, password: PASSWORD, platformRole });
      const membership = await addMembership({
        userId: user.id,
        clinicId,
        role,
        status,
        suspendedAt: status === 'SUSPENDED' ? new Date() : null,
        isPrimary: true,
      });
      if (doctor) {
        await createDoctorProfile({ clinicId, membershipId: membership.id });
      }
      if (clinicId) await setActiveClinic(user.id, clinicId);
      return user;
    }

    for (const role of CLINIC_ROLES) {
      await member({
        email: `matrix-${role.toLowerCase()}@test.opdflow.local`,
        role,
        clinicId: clinic.id,
        doctor: role === 'DOCTOR',
      });
    }
    await createUser({
      email: 'matrix-superadmin@test.opdflow.local',
      name: 'Matrix Super Admin',
      password: PASSWORD,
      platformRole: 'SUPER_ADMIN',
    });
    await member({
      email: 'matrix-suspended-clinic@test.opdflow.local',
      role: 'CLINIC_ADMIN',
      clinicId: suspendedClinic.id,
    });
    await member({
      email: 'matrix-suspended-member@test.opdflow.local',
      role: 'NURSE',
      clinicId: clinic.id,
      status: 'SUSPENDED',
    });

    cookies = {
      superAdmin: await signInCookie(app, 'matrix-superadmin@test.opdflow.local', PASSWORD),
      suspendedClinicAdmin: await signInCookie(
        app,
        'matrix-suspended-clinic@test.opdflow.local',
        PASSWORD,
      ),
      suspendedMember: await signInCookie(app, 'matrix-suspended-member@test.opdflow.local', PASSWORD),
      byRole: {},
    };
    for (const role of CLINIC_ROLES) {
      cookies.byRole[role] = await signInCookie(
        app,
        `matrix-${role.toLowerCase()}@test.opdflow.local`,
        PASSWORD,
      );
    }
  });

  it('tags every non-public route with auth plus one capability or clinic scope', () => {
    expect(protectedRoutes.length).toBeGreaterThan(80);
    for (const route of routes) {
      const key = `${route.method} ${route.path}`;
      if (PUBLIC_ROUTES.has(key)) {
        expect(route.hasAuth, `${key} must stay public`).toBe(false);
        continue;
      }
      expect(route.hasAuth, `${key} requires requireAuth`).toBe(true);
      if (AUTH_ONLY_ROUTES.has(key)) {
        expect(route.rbac, `${key} is session-only`).toEqual([{ kind: 'auth' }]);
        continue;
      }
      const authorization = route.rbac.filter((entry) => entry.kind !== 'auth');
      expect(authorization.length, `${key} must declare exactly one rbac rule`).toBe(1);
      const rule = authorization[0];
      expect(['permission', 'clinicContext', 'platformAdmin'], key).toContain(rule.kind);
      if (rule.kind === 'permission') {
        expect(CAPABILITY_ROLES[rule.capability], `${key} unknown capability`).toBeDefined();
        expect(rule.allowedRoles, `${key} roles match matrix`).toEqual(
          allowedRolesFor(rule.capability),
        );
        expect(rule.platform).toBe(isPlatformCapability(rule.capability));
        expect(route.path.startsWith('/api/platform'), `${key} platform path vs capability`).toBe(
          rule.platform,
        );
      } else if (rule.kind === 'clinicContext') {
        expect(Array.isArray(rule.allowedRoles) || rule.allowedRoles === null, key).toBe(true);
      }
    }
  });

  it('rejects unauthenticated requests on every protected route with 401', async () => {
    for (const route of protectedRoutes) {
      const response = await requestFor(route, null);
      expect(response.status, `${route.method} ${route.path}`).toBe(401);
      expect(response.body.error.code, `${route.method} ${route.path}`).toBe('UNAUTHENTICATED');
    }
  });

  it('denies every disallowed role, platform admin, and inactive membership before handlers', async () => {
    for (const route of protectedRoutes) {
      const key = `${route.method} ${route.path}`;
      if (AUTH_ONLY_ROUTES.has(key)) continue;
      const rule = route.rbac.find((entry) => entry.kind !== 'auth');
      const clinicScoped = rule.kind !== 'permission' || !rule.platform;
      const allowed = rule.kind === 'permission' ? rule.allowedRoles : rule.allowedRoles || CLINIC_ROLES;

      const cases = [];
      if (clinicScoped) {
        for (const role of CLINIC_ROLES) {
          if (!allowed.includes(role)) {
            cases.push({ label: `role:${role}`, cookie: cookies.byRole[role], code: 'FORBIDDEN' });
          }
        }
        cases.push({
          label: 'platform-superadmin',
          cookie: cookies.superAdmin,
          code: 'CLINIC_CONTEXT_REQUIRED',
        });
        cases.push({
          label: 'suspended-clinic-admin',
          cookie: cookies.suspendedClinicAdmin,
          code: 'CLINIC_SUSPENDED',
        });
        cases.push({
          label: 'suspended-member',
          cookie: cookies.suspendedMember,
          code: 'MEMBERSHIP_INACTIVE',
        });
      } else {
        for (const role of CLINIC_ROLES) {
          cases.push({ label: `role:${role}`, cookie: cookies.byRole[role], code: 'FORBIDDEN' });
        }
        cases.push({
          label: 'suspended-clinic-admin',
          cookie: cookies.suspendedClinicAdmin,
          code: 'FORBIDDEN',
        });
        cases.push({
          label: 'suspended-member',
          cookie: cookies.suspendedMember,
          code: 'FORBIDDEN',
        });
      }

      for (const testCase of cases) {
        const response = await requestFor(route, testCase.cookie);
        expect(response.status, `${key} ${testCase.label}`).toBe(403);
        expect(response.body.error.code, `${key} ${testCase.label}`).toBe(testCase.code);
      }
    }
  });
});
