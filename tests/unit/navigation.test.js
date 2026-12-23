import { describe, expect, it } from 'vitest';
import { safeNextPath, waitDurationText } from '../../src/features/auth/navigation.js';

describe('safeNextPath', () => {
  it('keeps internal app destinations with query strings', () => {
    expect(safeNextPath('/app')).toBe('/app');
    expect(safeNextPath('/app/queue?tab=waiting')).toBe('/app/queue?tab=waiting');
    expect(safeNextPath('/platform')).toBe('/platform');
    expect(safeNextPath('/platform/clinics/abc?tab=audit')).toBe('/platform/clinics/abc?tab=audit');
    expect(safeNextPath('  /app  ')).toBe('/app');
  });

  it('rejects platform lookalike paths', () => {
    expect(safeNextPath('/platform-evil')).toBe('/app');
    expect(safeNextPath('/app/../platform')).toBe('/platform');
    expect(safeNextPath('/clinics/1')).toBe('/app');
  });

  it('rejects external, protocol-relative, backslash, and control-character payloads', () => {
    for (const value of [
      'https://evil.example/app',
      '//evil.example/app',
      '/\\evil.example/app',
      '\\\\evil.example',
      'javascript:alert(1)',
      '/login',
      '/app\nmalicious',
      '',
      null,
      undefined,
      123,
    ]) {
      expect(safeNextPath(value), String(value)).toBe('/app');
    }
    expect(safeNextPath('/login', '/app')).toBe('/app');
  });

  it('truncates or rejects overly long destinations', () => {
    expect(safeNextPath(`/app/${'a'.repeat(600)}`)).toBe('/app');
  });
});

describe('waitDurationText', () => {
  it('formats seconds and minutes in plain language', () => {
    expect(waitDurationText(1)).toBe('1 second');
    expect(waitDurationText(45)).toBe('45 seconds');
    expect(waitDurationText(60)).toBe('1 minute');
    expect(waitDurationText(61)).toBe('2 minutes');
    expect(waitDurationText(0)).toBe('a moment');
    expect(waitDurationText(undefined)).toBe('a moment');
  });
});
