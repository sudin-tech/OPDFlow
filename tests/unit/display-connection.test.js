import { describe, expect, it } from 'vitest';
import { REALTIME_STATUS } from '../../src/lib/realtime-registry.js';
import {
  DISPLAY_CONNECTION,
  DISPLAY_POLL_MS,
  displayLiveTopic,
  resolveDisplayConnection,
} from '../../src/features/display/display-connection.js';

const ACTIVE_CLINIC = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'display-clinic',
  status: 'ACTIVE',
  membershipStatus: 'ACTIVE',
};

describe('display connection state', () => {
  it('uses a five second polling interval', () => {
    expect(DISPLAY_POLL_MS).toBe(5000);
  });

  it('reports polling for unauthenticated displays with the last updated time', () => {
    expect(
      resolveDisplayConnection({
        liveEligible: false,
        realtimeStatus: REALTIME_STATUS.OFFLINE,
        isError: false,
        updatedAt: '10:30 AM',
      }),
    ).toEqual({
      state: DISPLAY_CONNECTION.POLLING,
      indicator: 'Polling',
      note: 'Polling every 5 seconds. Updated 10:30 AM.',
    });
  });

  it('omits the timestamp when no confirmed update exists yet', () => {
    const connection = resolveDisplayConnection({
      liveEligible: false,
      realtimeStatus: REALTIME_STATUS.LIVE,
      isError: false,
      updatedAt: null,
    });
    expect(connection.state).toBe(DISPLAY_CONNECTION.POLLING);
    expect(connection.note).toBe('Polling every 5 seconds.');
  });

  it('reports live only for an eligible session with a live channel', () => {
    expect(
      resolveDisplayConnection({
        liveEligible: true,
        realtimeStatus: REALTIME_STATUS.LIVE,
        isError: false,
        updatedAt: '10:31 AM',
      }),
    ).toEqual({
      state: DISPLAY_CONNECTION.LIVE,
      indicator: 'Live',
      note: 'Live updates. Updated 10:31 AM.',
    });
  });

  it('reports reconnecting while eligible but not yet subscribed and keeps polling copy', () => {
    const connection = resolveDisplayConnection({
      liveEligible: true,
      realtimeStatus: REALTIME_STATUS.RECONNECTING,
      isError: false,
      updatedAt: '10:32 AM',
    });
    expect(connection.state).toBe(DISPLAY_CONNECTION.RECONNECTING);
    expect(connection.indicator).toBe('Reconnecting');
    expect(connection.note).toBe(
      'Polling every 5 seconds while the live channel reconnects. Updated 10:32 AM.',
    );
  });

  it('reports offline for an eligible session when the realtime channel is offline', () => {
    const connection = resolveDisplayConnection({
      liveEligible: true,
      realtimeStatus: REALTIME_STATUS.OFFLINE,
      isError: false,
      updatedAt: '10:33 AM',
    });
    expect(connection.state).toBe(DISPLAY_CONNECTION.OFFLINE);
    expect(connection.indicator).toBe('Offline');
    expect(connection.note).toBe('Polling every 5 seconds. Updated 10:33 AM.');
  });

  it('keeps the last confirmed tokens and timestamp on a failed refresh', () => {
    for (const realtimeStatus of [REALTIME_STATUS.LIVE, REALTIME_STATUS.OFFLINE]) {
      const connection = resolveDisplayConnection({
        liveEligible: true,
        realtimeStatus,
        isError: true,
        updatedAt: '10:34 AM',
      });
      expect(connection.state).toBe(DISPLAY_CONNECTION.RECONNECTING);
      expect(connection.indicator).toBe('Reconnecting');
      expect(connection.note).toBe('Showing the last confirmed tokens. Updated 10:34 AM.');
    }

    const withoutStamp = resolveDisplayConnection({
      liveEligible: false,
      realtimeStatus: REALTIME_STATUS.OFFLINE,
      isError: true,
      updatedAt: null,
    });
    expect(withoutStamp.note).toBe('Showing the last confirmed tokens.');
  });
});

describe('displayLiveTopic', () => {
  const clinicId = ACTIVE_CLINIC.id;

  it('returns the display topic for a matching active clinic session', () => {
    expect(displayLiveTopic('display-clinic', ACTIVE_CLINIC)).toBe(`clinic:${clinicId}:display`);
  });

  it('allows a session without membershipStatus when the clinic is active', () => {
    const { membershipStatus: _unused, ...clinic } = ACTIVE_CLINIC;
    expect(displayLiveTopic('display-clinic', clinic)).toBe(`clinic:${clinicId}:display`);
  });

  it('refuses a slug mismatch so one clinic session cannot subscribe to another display', () => {
    expect(displayLiveTopic('other-clinic', ACTIVE_CLINIC)).toBeNull();
  });

  it('refuses suspended clinics and inactive memberships', () => {
    expect(displayLiveTopic('display-clinic', { ...ACTIVE_CLINIC, status: 'SUSPENDED' })).toBeNull();
    expect(displayLiveTopic('display-clinic', { ...ACTIVE_CLINIC, membershipStatus: 'SUSPENDED' })).toBeNull();
    expect(displayLiveTopic('display-clinic', { ...ACTIVE_CLINIC, membershipStatus: 'REVOKED' })).toBeNull();
  });

  it('returns null for missing slug, clinic, or clinic id', () => {
    expect(displayLiveTopic('', ACTIVE_CLINIC)).toBeNull();
    expect(displayLiveTopic('display-clinic', null)).toBeNull();
    expect(displayLiveTopic('display-clinic', { ...ACTIVE_CLINIC, id: null })).toBeNull();
  });
});
