import { getSupabaseClient } from './supabase.js';

export const MAX_ACTIVE_CHANNELS = 3;
export const MAX_DEDUPE_ENTRIES = 500;
export const DEDUPE_WINDOW_MS = 5 * 60_000;
export const RECONNECT_DELAYS_MS = [500, 1000, 2000, 5000, 10_000];
export const REALTIME_STATUS = Object.freeze({
  LIVE: 'live',
  RECONNECTING: 'reconnecting',
  OFFLINE: 'offline',
});

const GAP_DEBOUNCE_MS = 250;
const HINT_DEBOUNCE_MS = 150;

const TOPIC_PATTERNS = [
  /^clinic:[0-9a-f-]{36}:(?:queue|appointments|clinical|lab|documents|presence|display)$/i,
  /^clinic:[0-9a-f-]{36}:doctor:[0-9a-f-]{36}$/i,
  /^user:[0-9a-f-]{36}$/i,
  /^platform:clinics$/,
];

const ALLOWED_CHANGE_TABLES = new Set(['appointments', 'queue_entries', 'doctor_availability']);

export function isValidRealtimeTopic(topic) {
  return typeof topic === 'string' && TOPIC_PATTERNS.some((pattern) => pattern.test(topic));
}

export function normalizeEvents(events) {
  if (events === undefined || events === null) return new Set(['*']);
  const list = Array.isArray(events) ? events : [events];
  const set = new Set(list.filter((value) => typeof value === 'string' && value.length > 0));
  if (set.size === 0) set.add('*');
  return set;
}

function normalizePostgresChanges(changes) {
  if (!Array.isArray(changes)) return [];
  const seen = new Set();
  const list = [];
  for (const change of changes) {
    if (!change || typeof change.table !== 'string' || !ALLOWED_CHANGE_TABLES.has(change.table)) continue;
    const event = change.event || '*';
    const filter = typeof change.filter === 'string' && change.filter ? change.filter : null;
    const key = `${change.table}:${event}:${filter || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ table: change.table, event, filter });
  }
  return list;
}

function defaultIsOnline() {
  if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') return true;
  return navigator.onLine;
}

/**
 * Shared channel registry for the browser tab.
 *
 * - One subscription per topic shared across components; subscribers ref-count.
 * - At most MAX_ACTIVE_CHANNELS topics hold a Supabase channel at once (LRU).
 * - Envelopes are deduped by id and rejected when older than the highest seen
 *   entity version. Version gaps and Postgres change hints trigger a debounced
 *   resync instead of trusting event order.
 * - All channel state is disposable: identity reset clears every entry so no
 *   callback or token from a previous clinic survives a switch or sign-out.
 */
export function createRealtimeRegistry({
  getClient = getSupabaseClient,
  isOnline = defaultIsOnline,
  now = () => Date.now(),
} = {}) {
  const entries = new Map();
  let activeTopics = [];
  let nextSubscriberId = 1;
  let listenersAttached = false;
  let disposed = false;

  function notifyStatus(entry, status, { force = false } = {}) {
    if (!force && entry.status === status) return;
    entry.status = status;
    for (const subscriber of entry.subscribers.values()) {
      try {
        subscriber.onStatus?.(status);
      } catch {
        // Subscriber callbacks are isolated; one failure must not stop others.
      }
    }
  }

  function forEachSubscriber(entry, callback) {
    for (const subscriber of [...entry.subscribers.values()]) {
      try {
        callback(subscriber);
      } catch {
        // Keep notifying remaining subscribers.
      }
    }
  }

  function computeBindings(entry) {
    const events = new Set();
    const changes = new Map();
    for (const subscriber of entry.subscribers.values()) {
      for (const eventName of subscriber.events) events.add(eventName);
      for (const change of subscriber.postgresChanges) {
        changes.set(`${change.table}:${change.event}:${change.filter || ''}`, change);
      }
    }
    // A wildcard binding catches every broadcast event, so specific bindings
    // would only duplicate callbacks (deduped by id, but wasted work).
    const broadcastEvents = events.has('*') ? ['*'] : [...events].sort();
    const postgresChanges = [...changes.values()].sort((a, b) =>
      `${a.table}:${a.event}:${a.filter || ''}`.localeCompare(`${b.table}:${b.event}:${b.filter || ''}`),
    );
    const key = JSON.stringify([
      broadcastEvents,
      postgresChanges.map((change) => `${change.table}:${change.event}:${change.filter || ''}`),
    ]);
    return { broadcastEvents, postgresChanges, key };
  }

  function detachChannel(entry) {
    const channel = entry.channel;
    entry.channel = null;
    entry.generation += 1;
    entry.bindingKey = null;
    if (!channel) return;
    try {
      const result = channel.unsubscribe?.();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // A partially closed channel should not block teardown.
    }
  }

  function clearTimer(entry, key) {
    if (entry[key]) {
      clearTimeout(entry[key]);
      entry[key] = null;
    }
  }

  function resyncSubscribers(entry) {
    forEachSubscriber(entry, (subscriber) => subscriber.onResync?.());
  }

  function scheduleGapResync(entry, key = 'gapTimer', delay = GAP_DEBOUNCE_MS) {
    if (entry[key]) return;
    entry[key] = setTimeout(() => {
      entry[key] = null;
      if (!entries.has(entry.topic) || entry.subscribers.size === 0) return;
      resyncSubscribers(entry);
    }, delay);
  }

  function handleBroadcast(entry, message) {
    const envelope = message?.payload ?? message;
    if (!envelope || typeof envelope !== 'object') return;
    if (envelope.v !== 1) return;
    if (typeof envelope.id !== 'string' || typeof envelope.type !== 'string') return;
    const entity = envelope.entity;
    if (
      !entity ||
      typeof entity.type !== 'string' ||
      typeof entity.id !== 'string' ||
      !Number.isInteger(entity.version)
    ) {
      return;
    }

    const timestamp = now();
    const cutoff = timestamp - DEDUPE_WINDOW_MS;
    for (const [id, seenAt] of entry.dedupe) {
      if (entry.dedupe.size <= MAX_DEDUPE_ENTRIES && seenAt >= cutoff) break;
      entry.dedupe.delete(id);
    }
    if (entry.dedupe.has(envelope.id)) return;
    entry.dedupe.set(envelope.id, timestamp);
    while (entry.dedupe.size > MAX_DEDUPE_ENTRIES) {
      const oldest = entry.dedupe.keys().next().value;
      entry.dedupe.delete(oldest);
    }

    const entityKey = `${entity.type}:${entity.id}`;
    const lastVersion = entry.versions.get(entityKey);
    if (lastVersion !== undefined) {
      if (entity.version < lastVersion) return;
      if (entity.version > lastVersion + 1) {
        scheduleGapResync(entry);
      }
    }
    if (lastVersion === undefined || entity.version > lastVersion) {
      entry.versions.set(entityKey, entity.version);
    }

    forEachSubscriber(entry, (subscriber) => {
      if (!subscriber.events.has('*') && !subscriber.events.has(envelope.type)) return;
      subscriber.onEvent?.(envelope);
    });
  }

  function handleChangeHint(entry, payload) {
    // Change hints carry no trusted UI payload; resync from the API instead.
    if (!payload || typeof payload !== 'object') return;
    scheduleGapResync(entry, 'hintTimer', HINT_DEBOUNCE_MS);
  }

  function openChannel(entry) {
    if (entry.channel) return;
    if (!isOnline()) {
      notifyStatus(entry, REALTIME_STATUS.OFFLINE);
      return;
    }
    let client;
    try {
      client = getClient();
    } catch {
      client = null;
    }
    if (!client || typeof client.channel !== 'function') {
      notifyStatus(entry, REALTIME_STATUS.OFFLINE);
      scheduleReconnect(entry);
      return;
    }

    const bindings = computeBindings(entry);
    entry.bindingKey = bindings.key;
    entry.generation += 1;
    const generation = entry.generation;
    let channel;
    try {
      channel = client.channel(entry.topic, {
        config: { private: true, broadcast: { ack: false, self: false } },
      });
    } catch {
      notifyStatus(entry, REALTIME_STATUS.OFFLINE);
      scheduleReconnect(entry);
      return;
    }
    entry.channel = channel;
    entry.status = isOnline() ? REALTIME_STATUS.RECONNECTING : REALTIME_STATUS.OFFLINE;
    // Push the connecting status to subscribers without skipping notification
    // when the entry was already 'reconnecting'.
    for (const subscriber of entry.subscribers.values()) {
      try {
        subscriber.onStatus?.(entry.status);
      } catch {
        // Isolated callback.
      }
    }

    for (const eventName of bindings.broadcastEvents) {
      channel.on('broadcast', { event: eventName }, (message) => {
        if (entry.generation !== generation || entry.channel !== channel) return;
        handleBroadcast(entry, message);
      });
    }
    for (const change of bindings.postgresChanges) {
      const filter = { event: change.event, schema: 'public', table: change.table };
      if (change.filter) filter.filter = change.filter;
      channel.on('postgres_changes', filter, (payload) => {
        if (entry.generation !== generation || entry.channel !== channel) return;
        handleChangeHint(entry, payload);
      });
    }

    try {
      channel.subscribe((status) => {
        if (entry.generation !== generation || entry.channel !== channel) return;
        if (status === 'SUBSCRIBED') {
          clearTimer(entry, 'retryTimer');
          entry.retryAttempt = 0;
          notifyStatus(entry, REALTIME_STATUS.LIVE);
          resyncSubscribers(entry);
          return;
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          notifyStatus(entry, isOnline() ? REALTIME_STATUS.RECONNECTING : REALTIME_STATUS.OFFLINE);
          scheduleReconnect(entry);
        }
      });
    } catch {
      notifyStatus(entry, REALTIME_STATUS.OFFLINE);
      scheduleReconnect(entry);
    }
  }

  function reopenChannel(entry) {
    clearTimer(entry, 'retryTimer');
    detachChannel(entry);
    if (!entries.has(entry.topic) || entry.subscribers.size === 0) return;
    if (!isOnline()) {
      notifyStatus(entry, REALTIME_STATUS.OFFLINE);
      return;
    }
    openChannel(entry);
  }

  function scheduleReconnect(entry) {
    if (entry.retryTimer) return;
    if (!entries.has(entry.topic) || entry.subscribers.size === 0) return;
    if (!isOnline()) {
      notifyStatus(entry, REALTIME_STATUS.OFFLINE);
      return;
    }
    const delay = RECONNECT_DELAYS_MS[Math.min(entry.retryAttempt, RECONNECT_DELAYS_MS.length - 1)];
    entry.retryAttempt += 1;
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = null;
      if (!entries.has(entry.topic) || entry.subscribers.size === 0) return;
      reopenChannel(entry);
    }, delay);
  }

  function touchActive(topic) {
    activeTopics = activeTopics.filter((item) => item !== topic);
    activeTopics.push(topic);
  }

  function rebalance(preferredTopic = null) {
    activeTopics = activeTopics.filter((topic) => entries.has(topic));
    if (preferredTopic && entries.has(preferredTopic)) {
      touchActive(preferredTopic);
    }
    // Evict least recently used topics beyond the allowlist; they stay
    // registered but detach their channels and fall back to polling.
    while (activeTopics.length > MAX_ACTIVE_CHANNELS) {
      const candidates = activeTopics.filter((topic) => topic !== preferredTopic);
      const victimTopic = candidates[0] ?? activeTopics[0];
      activeTopics = activeTopics.filter((topic) => topic !== victimTopic);
      const victim = entries.get(victimTopic);
      if (victim) {
        clearTimer(victim, 'retryTimer');
        detachChannel(victim);
        // Force notification even when the status is already reconnecting so
        // subscribers learn that the topic moved to standby.
        notifyStatus(victim, isOnline() ? REALTIME_STATUS.RECONNECTING : REALTIME_STATUS.OFFLINE, {
          force: true,
        });
      }
    }
    // Promote standby entries with remaining demand into free slots.
    if (activeTopics.length < MAX_ACTIVE_CHANNELS) {
      const standby = [...entries.values()]
        .filter((entry) => !activeTopics.includes(entry.topic) && entry.subscribers.size > 0)
        .sort((a, b) => b.lastUsed - a.lastUsed);
      for (const entry of standby) {
        if (activeTopics.length >= MAX_ACTIVE_CHANNELS) break;
        activeTopics.push(entry.topic);
      }
    }
    for (const topic of activeTopics) {
      const entry = entries.get(topic);
      if (!entry || entry.subscribers.size === 0) continue;
      if (!entry.channel) openChannel(entry);
    }
  }

  function dropEntry(entry) {
    clearTimer(entry, 'retryTimer');
    clearTimer(entry, 'gapTimer');
    clearTimer(entry, 'hintTimer');
    detachChannel(entry);
    entry.subscribers.clear();
    entries.delete(entry.topic);
    activeTopics = activeTopics.filter((topic) => topic !== entry.topic);
  }

  function handleOffline() {
    for (const entry of entries.values()) {
      clearTimer(entry, 'retryTimer');
      detachChannel(entry);
      notifyStatus(entry, REALTIME_STATUS.OFFLINE);
    }
  }

  function handleOnline() {
    for (const topic of activeTopics) {
      const entry = entries.get(topic);
      if (!entry || entry.subscribers.size === 0) continue;
      entry.retryAttempt = 0;
      reopenChannel(entry);
    }
  }

  function handleVisibility() {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    if (!isOnline()) return;
    for (const topic of activeTopics) {
      const entry = entries.get(topic);
      if (!entry || entry.subscribers.size === 0) continue;
      if (entry.status === REALTIME_STATUS.LIVE) continue;
      if (entry.channel && !entry.retryTimer) continue;
      entry.retryAttempt = 0;
      reopenChannel(entry);
    }
  }

  function handleIdentityReset() {
    for (const entry of [...entries.values()]) {
      clearTimer(entry, 'retryTimer');
      clearTimer(entry, 'gapTimer');
      clearTimer(entry, 'hintTimer');
      detachChannel(entry);
      const subscribers = [...entry.subscribers.values()];
      entry.subscribers.clear();
      for (const subscriber of subscribers) {
        try {
          subscriber.onStatus?.(REALTIME_STATUS.OFFLINE);
        } catch {
          // Isolated callback.
        }
      }
    }
    entries.clear();
    activeTopics = [];
  }

  function attachListeners() {
    if (listenersAttached || disposed) return;
    listenersAttached = true;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('offline', handleOffline);
      window.addEventListener('online', handleOnline);
      window.addEventListener('opdflow:realtime-identity-reset', handleIdentityReset);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
  }

  function subscribe(topic, options = {}) {
    if (!isValidRealtimeTopic(topic)) {
      try {
        options.onStatus?.(REALTIME_STATUS.OFFLINE);
      } catch {
        // Ignore subscriber callback failures.
      }
      return () => {};
    }
    attachListeners();
    let entry = entries.get(topic);
    if (!entry) {
      entry = {
        topic,
        subscribers: new Map(),
        channel: null,
        status: isOnline() ? REALTIME_STATUS.RECONNECTING : REALTIME_STATUS.OFFLINE,
        retryAttempt: 0,
        retryTimer: null,
        gapTimer: null,
        hintTimer: null,
        generation: 0,
        bindingKey: null,
        dedupe: new Map(),
        versions: new Map(),
        lastUsed: now(),
      };
      entries.set(topic, entry);
    }

    let initialNotified = false;
    const subscriber = {
      id: nextSubscriberId,
      events: normalizeEvents(options.events ?? options.event),
      postgresChanges: normalizePostgresChanges(options.postgresChanges),
      onEvent: options.onEvent,
      onResync: options.onResync,
      onStatus: options.onStatus
        ? (status) => {
            initialNotified = true;
            options.onStatus(status);
          }
        : undefined,
    };
    nextSubscriberId += 1;
    entry.subscribers.set(subscriber.id, subscriber);
    entry.lastUsed = now();

    const bindings = computeBindings(entry);
    if (entry.channel && entry.bindingKey !== bindings.key) {
      // New event/table binding requested by a subscriber: rebuild the channel
      // so Supabase receives the complete binding list on subscribe.
      detachChannel(entry);
    }
    rebalance(topic);

    // Report after rebalance so a caller checking isStandby(topic) sees the
    // resolved slot state rather than the pre-rebalance registration. Active
    // topics may already have been notified synchronously by openChannel.
    if (!initialNotified) {
      try {
        subscriber.onStatus?.(entry.status);
      } catch {
        // Isolated callback.
      }
    }

    return function unsubscribe() {
      const current = entries.get(topic);
      if (!current || !current.subscribers.has(subscriber.id)) return;
      current.subscribers.delete(subscriber.id);
      if (current.subscribers.size === 0) {
        dropEntry(current);
        rebalance();
        return;
      }
      const nextBindings = computeBindings(current);
      if (current.channel && current.bindingKey !== nextBindings.key) {
        detachChannel(current);
      }
      rebalance();
    };
  }

  return {
    subscribe,
    getStatus(topic) {
      return entries.get(topic)?.status || REALTIME_STATUS.OFFLINE;
    },
    getActiveTopicCount() {
      return activeTopics.length;
    },
    getActiveTopics() {
      return [...activeTopics];
    },
    getMaxActiveChannels() {
      return MAX_ACTIVE_CHANNELS;
    },
    isStandby(topic) {
      const entry = entries.get(topic);
      return Boolean(entry && entry.subscribers.size > 0 && !activeTopics.includes(topic));
    },
    getStandbyTopics() {
      return [...entries.values()]
        .filter((entry) => entry.subscribers.size > 0 && !activeTopics.includes(entry.topic))
        .sort((a, b) => b.lastUsed - a.lastUsed)
        .map((entry) => entry.topic);
    },
    getSubscriberCount(topic) {
      return entries.get(topic)?.subscribers.size || 0;
    },
    /** Drop every channel and subscriber status on clinic switch / sign-out. */
    resetIdentity() {
      handleIdentityReset();
    },
    /** Test/teardown helper: remove every channel and listener without emitting status. */
    dispose() {
      disposed = true;
      for (const entry of [...entries.values()]) {
        clearTimer(entry, 'retryTimer');
        clearTimer(entry, 'gapTimer');
        clearTimer(entry, 'hintTimer');
        detachChannel(entry);
        entry.subscribers.clear();
      }
      entries.clear();
      activeTopics = [];
      if (listenersAttached) {
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('offline', handleOffline);
          window.removeEventListener('online', handleOnline);
          window.removeEventListener('opdflow:realtime-identity-reset', handleIdentityReset);
        }
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', handleVisibility);
        }
        listenersAttached = false;
      }
    },
  };
}

export const realtimeRegistry = createRealtimeRegistry();
