import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { REALTIME_STATUS, realtimeRegistry } from './realtime-registry.js';

const EVENT_INVALIDATE_DEBOUNCE_MS = 120;

function normalizeQueryKeyList(queryKeys) {
  if (!Array.isArray(queryKeys) || queryKeys.length === 0) return [];
  // A single React Query key is an array whose first element is a string.
  // A list of keys is an array of arrays.
  if (Array.isArray(queryKeys[0])) return queryKeys.filter((key) => Array.isArray(key) && key.length > 0);
  return [queryKeys];
}

/**
 * Polling fallback interval for the given Realtime status. While the channel is
 * live, polling stops; otherwise the caller's interval is returned. TanStack
 * Query pauses interval refetches while the tab is hidden.
 */
export function realtimePollingInterval(status, intervalMs) {
  return status === REALTIME_STATUS.LIVE ? false : intervalMs;
}

/**
 * Subscribe a component to one private Realtime topic through the shared
 * registry. The returned status is `live` only after `SUBSCRIBED`; any other
 * value means the component should poll instead.
 *
 * - On `SUBSCRIBED`, declared `queryKeys` are invalidated and active queries
 *   refetched so events missed while disconnected are recovered.
 * - Each accepted broadcast event calls `onEvent` (optional) and invalidates
 *   `queryKeys` (coalesced briefly for bursts).
 * - Unmount, `enabled = false`, clinic switches, sign-out, and identity resets
 *   tear the subscription down immediately.
 */
export function useRealtimeChannel(topic, options = {}) {
  return useRealtimeTopicState(topic, options).status;
}

/**
 * Same subscription lifecycle as useRealtimeChannel, plus `standby` when the
 * topic is registered but paused because the active channel limit is in use.
 */
export function useRealtimeTopicState(topic, { event, events, onEvent, queryKeys, enabled = true, postgresChanges } = {}) {
  const queryClient = useQueryClient();
  const active = Boolean(enabled && topic);
  const [topicState, setTopicState] = useState({
    topic: null,
    status: REALTIME_STATUS.OFFLINE,
    standby: false,
  });
  const onEventRef = useRef(onEvent);
  const queryKeysRef = useRef(queryKeys);

  useEffect(() => {
    onEventRef.current = onEvent;
    queryKeysRef.current = queryKeys;
  });

  const rawEvents = events ?? event;
  const eventsKey = Array.isArray(rawEvents)
    ? [...rawEvents].filter(Boolean).sort().join('|') || '*'
    : rawEvents || '*';
  const changesKey = postgresChanges ? JSON.stringify(postgresChanges) : '[]';

  useEffect(() => {
    if (!active) return undefined;

    const subscriptionTopic = topic;
    let invalidateTimer = null;
    const invalidateNow = () => {
      if (invalidateTimer) {
        clearTimeout(invalidateTimer);
        invalidateTimer = null;
      }
      const keys = normalizeQueryKeyList(queryKeysRef.current);
      for (const queryKey of keys) {
        queryClient.invalidateQueries({ queryKey, refetchType: 'active' });
      }
    };
    const scheduleInvalidate = () => {
      if (invalidateTimer) return;
      invalidateTimer = setTimeout(() => {
        invalidateTimer = null;
        invalidateNow();
      }, EVENT_INVALIDATE_DEBOUNCE_MS);
    };

    let parsedChanges;
    try {
      const parsed = JSON.parse(changesKey);
      parsedChanges = Array.isArray(parsed) ? parsed : [];
    } catch {
      parsedChanges = [];
    }

    const unsubscribe = realtimeRegistry.subscribe(subscriptionTopic, {
      events: eventsKey.split('|'),
      postgresChanges: parsedChanges,
      onEvent: (envelope) => {
        onEventRef.current?.(envelope);
        scheduleInvalidate();
      },
      onResync: invalidateNow,
      onStatus: (nextStatus) =>
        setTopicState({
          topic: subscriptionTopic,
          status: nextStatus,
          standby: realtimeRegistry.isStandby(subscriptionTopic),
        }),
    });

    return () => {
      if (invalidateTimer) clearTimeout(invalidateTimer);
      unsubscribe();
    };
  }, [active, topic, eventsKey, changesKey, queryClient]);

  if (!active) return { status: REALTIME_STATUS.OFFLINE, standby: false };
  if (topicState.topic === topic) return { status: topicState.status, standby: topicState.standby };
  return { status: REALTIME_STATUS.RECONNECTING, standby: false };
}
