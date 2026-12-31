import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_ROLES,
  CLINIC_ROLES,
  allowedRolesFor,
  can,
  capabilitiesForRole,
  isPlatformCapability,
} from '../../server/lib/rbac.js';

const KNOWN_ROLES = new Set(['SUPER_ADMIN', ...CLINIC_ROLES]);
const CLINIC_ROLE_SET = new Set(CLINIC_ROLES);

describe('RBAC capability matrix', () => {
  it('only references known roles without duplicates and keeps every list frozen', () => {
    for (const [capability, roles] of Object.entries(CAPABILITY_ROLES)) {
      expect(Object.isFrozen(roles), capability).toBe(true);
      expect(new Set(roles).size, capability).toBe(roles.length);
      for (const role of roles) {
        expect(KNOWN_ROLES.has(role), `${capability}: ${role}`).toBe(true);
      }
      if (isPlatformCapability(capability)) {
        expect(roles).toEqual(['SUPER_ADMIN']);
      } else {
        expect(roles.some((role) => CLINIC_ROLE_SET.has(role))).toBe(true);
      }
    }
  });

  it('matches the documented security matrix for key capabilities', () => {
    expect(allowedRolesFor('staff.manage')).toEqual(['CLINIC_ADMIN']);
    expect(allowedRolesFor('clinical.read')).toEqual(['DOCTOR', 'NURSE']);
    expect(allowedRolesFor('queue.allocate')).toEqual(['CLINIC_ADMIN', 'DOCTOR', 'RECEPTIONIST']);
    expect(allowedRolesFor('documents.view')).toEqual([
      'CLINIC_ADMIN',
      'DOCTOR',
      'NURSE',
      'RECEPTIONIST',
      'LAB_TECHNICIAN',
    ]);
    expect(allowedRolesFor('documents.upload')).toEqual([
      'CLINIC_ADMIN',
      'DOCTOR',
      'NURSE',
      'RECEPTIONIST',
      'LAB_TECHNICIAN',
    ]);
    expect(allowedRolesFor('documents.share')).toEqual(['CLINIC_ADMIN', 'DOCTOR']);
    expect(allowedRolesFor('lab.tests.manage')).toEqual(['CLINIC_ADMIN', 'LAB_TECHNICIAN']);
    expect(allowedRolesFor('lab.orders.create')).toEqual(['DOCTOR']);
    expect(allowedRolesFor('lab.orders.read')).toEqual([
      'CLINIC_ADMIN',
      'DOCTOR',
      'NURSE',
      'LAB_TECHNICIAN',
    ]);
    expect(allowedRolesFor('lab.orders.status')).toEqual([
      'DOCTOR',
      'NURSE',
      'LAB_TECHNICIAN',
    ]);
    expect(allowedRolesFor('clinic.analytics.read')).toEqual(['CLINIC_ADMIN', 'DOCTOR']);
    expect(allowedRolesFor('clinic.analytics.export')).toEqual(['CLINIC_ADMIN']);
    expect(allowedRolesFor('clinic.audit.read')).toEqual(['CLINIC_ADMIN']);
    expect(allowedRolesFor('platform.clinics.manage')).toEqual(['SUPER_ADMIN']);
    expect(allowedRolesFor('platform.audit.read')).toEqual(['SUPER_ADMIN']);
  });

  it('enforces allow and deny checks for clinic roles', () => {
    expect(can('CLINIC_ADMIN', 'staff.manage')).toBe(true);
    expect(can('DOCTOR', 'staff.manage')).toBe(false);
    expect(can('DOCTOR', 'clinical.read')).toBe(true);
    expect(can('NURSE', 'clinical.read')).toBe(true);
    expect(can('CLINIC_ADMIN', 'clinical.read')).toBe(false);
    expect(can('RECEPTIONIST', 'clinical.read')).toBe(false);
    expect(can('LAB_TECHNICIAN', 'clinical.read')).toBe(false);
    expect(can('RECEPTIONIST', 'patients.write')).toBe(true);
    expect(can('LAB_TECHNICIAN', 'patients.read')).toBe(false);
    expect(can('LAB_TECHNICIAN', 'lab.orders.status')).toBe(true);
    expect(can('NURSE', 'queue.allocate')).toBe(false);
  });

  it('never grants clinic capabilities to a platform SUPER_ADMIN role and vice versa', () => {
    expect(can('SUPER_ADMIN', 'platform.clinics.manage')).toBe(true);
    expect(can('SUPER_ADMIN', 'staff.manage')).toBe(false);
    expect(can('SUPER_ADMIN', 'patients.read')).toBe(false);
    expect(can('SUPER_ADMIN', 'clinical.read')).toBe(false);
    expect(can('CLINIC_ADMIN', 'platform.clinics.manage')).toBe(false);
    expect(can('CLINIC_ADMIN', 'platform.metrics.read')).toBe(false);
    expect(can('CLINIC_ADMIN', 'platform.audit.read')).toBe(false);
  });

  it('enforces every capability against every known role from the matrix', () => {
    const roles = ['SUPER_ADMIN', ...CLINIC_ROLES];
    for (const [capability, allowed] of Object.entries(CAPABILITY_ROLES)) {
      expect(Object.keys(CAPABILITY_ROLES).length, capability).toBeGreaterThan(0);
      for (const role of roles) {
        expect(can(role, capability), `${role} -> ${capability}`).toBe(allowed.includes(role));
        const listed = capabilitiesForRole(role).includes(capability);
        expect(listed, `${role} list -> ${capability}`).toBe(allowed.includes(role));
      }
    }
  });

  it('returns null/empty for unknown capabilities or roles', () => {
    expect(allowedRolesFor('not.a.capability')).toBeNull();
    expect(can('CLINIC_ADMIN', 'not.a.capability')).toBe(false);
    expect(can(null, 'patients.read')).toBe(false);
    expect(can('UNKNOWN_ROLE', 'patients.read')).toBe(false);
    expect(capabilitiesForRole('UNKNOWN_ROLE')).toEqual([]);
    expect(capabilitiesForRole(null)).toEqual([]);
  });

  it('lists capabilities per role from the same matrix', () => {
    const admin = capabilitiesForRole('CLINIC_ADMIN');
    expect(admin).toContain('staff.manage');
    expect(admin).toContain('clinic.audit.read');
    expect(admin).not.toContain('clinical.read');
    expect(admin).not.toContain('platform.clinics.manage');

    const doctor = capabilitiesForRole('DOCTOR');
    expect(doctor).toContain('clinical.write');
    expect(doctor).not.toContain('staff.manage');

    const receptionist = capabilitiesForRole('RECEPTIONIST');
    expect(receptionist).toContain('queue.manage');
    expect(receptionist).not.toContain('clinical.read');

    const lab = capabilitiesForRole('LAB_TECHNICIAN');
    expect(lab).toContain('lab.orders.status');
    expect(lab).toContain('lab.tests.manage');
    expect(lab).not.toContain('patients.read');

    const superAdmin = capabilitiesForRole('SUPER_ADMIN');
    expect(superAdmin).toContain('platform.clinics.manage');
    expect(superAdmin).not.toContain('staff.manage');
    expect(superAdmin).not.toContain('patients.read');
  });
});
