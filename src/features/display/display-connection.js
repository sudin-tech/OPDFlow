import { REALTIME_STATUS } from '../../lib/realtime-registry.js';

export const DISPLAY_POLL_MS = 5000;

export const DISPLAY_CONNECTION = Object.freeze({
  LIVE: 'live',
  POLLING: 'polling',
  RECONNECTING: 'reconnecting',
  OFFLINE: 'offline',
});

const INDICATOR_LABELS = Object.freeze({
  [DISPLAY_CONNECTION.LIVE]: 'Live',
  [DISPLAY_CONNECTION.POLLING]: 'Polling',
  [DISPLAY_CONNECTION.RECONNECTING]: 'Reconnecting',
  [DISPLAY_CONNECTION.OFFLINE]: 'Offline',
});

/**
 * Resolve the display footer state from the authenticated realtime channel
 * status and the query error flag. Unauthenticated displays always report
 * polling; a failed background refresh keeps the last confirmed tokens and
 * says so without dropping the timestamp.
 */
export function resolveDisplayConnection({ liveEligible, realtimeStatus, isError, updatedAt }) {
  let state;
  if (isError) {
    state = DISPLAY_CONNECTION.RECONNECTING;
  } else if (!liveEligible) {
    state = DISPLAY_CONNECTION.POLLING;
  } else if (realtimeStatus === REALTIME_STATUS.LIVE) {
    state = DISPLAY_CONNECTION.LIVE;
  } else if (realtimeStatus === REALTIME_STATUS.OFFLINE) {
    state = DISPLAY_CONNECTION.OFFLINE;
  } else {
    state = DISPLAY_CONNECTION.RECONNECTING;
  }

  const stamp = updatedAt ? ` Updated ${updatedAt}.` : '';
  let note;
  if (isError) {
    note = `Showing the last confirmed tokens.${stamp}`;
  } else if (state === DISPLAY_CONNECTION.LIVE) {
    note = `Live updates.${stamp}`;
  } else if (state === DISPLAY_CONNECTION.OFFLINE) {
    note = `Polling every ${DISPLAY_POLL_MS / 1000} seconds.${stamp}`;
  } else if (state === DISPLAY_CONNECTION.RECONNECTING) {
    note = `Polling every ${DISPLAY_POLL_MS / 1000} seconds while the live channel reconnects.${stamp}`;
  } else {
    note = `Polling every ${DISPLAY_POLL_MS / 1000} seconds.${stamp}`;
  }

  return {
    state,
    indicator: INDICATOR_LABELS[state],
    note,
  };
}

/** Only a signed-in clinic session whose active clinic matches the display slug gets a live channel. */
export function displayLiveTopic(slug, activeClinic) {
  if (!slug || !activeClinic || typeof activeClinic.id !== 'string') return null;
  if (activeClinic.slug !== slug) return null;
  if (activeClinic.status !== 'ACTIVE') return null;
  if (activeClinic.membershipStatus && activeClinic.membershipStatus !== 'ACTIVE') return null;
  return `clinic:${activeClinic.id}:display`;
}
