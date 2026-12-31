import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_ACTIVE_CHANNELS,
  REALTIME_STATUS,
  createRealtimeRegistry,
  normalizeEvents,
} from '../../src/lib/realtime-registry.js';

const CLINIC_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_CLINIC_ID = '22222222-2222-4222-8222-222222222222';
const DOCTOR_ID = '33333333-3333-4333-8333-333333333333';

function topic(channel, clinicId = CLINIC_ID) {
  return `clinic:${clinicId}:${channel}`;
}

function createFakeClient() {
  const channels = [];
  const client = {
    channels,
    channel(name, options) {
      const handlers = { broadcast: [], postgres_changes: [] };
      const channel = {
        name,
        options,
        subscribeCallback: null,
        unsubscribed: false,
        on(type, filter, callback) {
          handlers[type].push({ filter, callback });
          return channel;
        },
        subscribe(callback) {
          channel.subscribeCallback = callback;
          return channel;
        },
        unsubscribe() {
          channel.unsubscribed = true;
          return Promise.resolve('ok');
        },
        emitBroadcast(event, payload) {
          for (const handler of handlers.broadcast) {
            if (handler.filter.event === '*' || handler.filter.event === event) {
              handler.callback({ type: 'broadcast', event, payload });
            }
          }
        },
        emitStatus(status) {
          channel.subscribeCallback?.(status);
        },
        emitPostgresChange(payload) {
          for (const handler of handlers.postgres_changes) {
            handler.callback(payload);
          }
        },
        handlerCount(type) {
          return handlers[type].length;
        },
      };
      channels.push(channel);
      return channel;
    },
  };
  return client;
}

function envelope(overrides = {}) {
  return {
    v: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    type: 'queue.entry.updated',
    clinicId: CLINIC_ID,
    occurredAt: '2026-12-27T10:00:00.000Z',
    entity: { type: 'queue_entry', id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', version: 2 },
    data: { status: 'CALLED', priority: 'NORMAL', doctorId: null, tokenNumber: 4 },
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('realtime registry', () => {
  it('shares one channel per topic and ref-counts subscribers', () => {
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const statusesA = [];
    const statusesB = [];

    const unsubA = registry.subscribe(topic('queue'), { onStatus: (status) => statusesA.push(status) });
    const unsubB = registry.subscribe(topic('queue'), { onStatus: (status) => statusesB.push(status) });
    expect(client.channels).toHaveLength(1);
    expect(registry.getSubscriberCount(topic('queue'))).toBe(2);
    expect(statusesA[0]).toBe(REALTIME_STATUS.RECONNECTING);
    expect(statusesB[0]).toBe(REALTIME_STATUS.RECONNECTING);

    unsubA();
    expect(client.channels[0].unsubscribed).toBe(false);
    expect(registry.getSubscriberCount(topic('queue'))).toBe(1);

    unsubB();
    expect(client.channels[0].unsubscribed).toBe(true);
    expect(registry.getSubscriberCount(topic('queue'))).toBe(0);
    expect(registry.getActiveTopicCount()).toBe(0);
  });

  it(`caps active channels at ${MAX_ACTIVE_CHANNELS} and promotes standby on release`, () => {
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const topics = ['queue', 'appointments', 'presence', 'display'].map((name) => topic(name));
    const statusByTopic = new Map();

    const unsubs = topics.map((name) =>
      registry.subscribe(name, {
        onStatus: (status) => statusByTopic.set(name, status),
      }),
    );
    expect(registry.getActiveTopicCount()).toBe(MAX_ACTIVE_CHANNELS);
    expect(client.channels.filter((channel) => !channel.unsubscribed)).toHaveLength(MAX_ACTIVE_CHANNELS);
    // The oldest topic was evicted and its channel detached.
    const evictedChannel = client.channels.find((channel) => channel.name === topics[0]);
    expect(evictedChannel.unsubscribed).toBe(true);
    expect(statusByTopic.get(topics[0])).toBe(REALTIME_STATUS.RECONNECTING);
    expect(registry.getActiveTopics()).not.toContain(topics[0]);

    // Releasing the newest topic promotes the evicted one back.
    unsubs[3]();
    expect(registry.getActiveTopics()).toContain(topics[0]);
    expect(client.channels.filter((channel) => channel.name === topics[0] && !channel.unsubscribed))
      .toHaveLength(1);
    unsubs.forEach((unsubscribe) => unsubscribe());
    expect(client.channels.every((channel) => channel.unsubscribed)).toBe(true);
  });

  it('exposes capacity and standby topics and reports resolved standby state to onStatus', () => {
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    expect(registry.getMaxActiveChannels()).toBe(MAX_ACTIVE_CHANNELS);
    expect(registry.getStandbyTopics()).toEqual([]);

    const topics = ['queue', 'appointments', 'presence', 'display'].map((name) => topic(name));
    const observed = [];
    const unsubs = topics.map((name) =>
      registry.subscribe(name, {
        onStatus: (status) => observed.push({ name, status, standby: registry.isStandby(name) }),
      }),
    );

    expect(registry.getActiveTopicCount()).toBe(MAX_ACTIVE_CHANNELS);
    for (const name of topics.slice(0, 3)) {
      expect(observed.find((item) => item.name === name)).toEqual({
        name,
        status: REALTIME_STATUS.RECONNECTING,
        standby: false,
      });
    }
    // The fourth topic takes a slot; the least recently used active topic
    // becomes standby and the new subscriber's initial onStatus already sees
    // the post-rebalance state.
    expect(observed.find((item) => item.name === topics[3])).toEqual({
      name: topics[3],
      status: REALTIME_STATUS.RECONNECTING,
      standby: false,
    });
    expect(registry.isStandby(topics[0])).toBe(true);
    expect(registry.isStandby(topics[3])).toBe(false);
    expect(registry.getStandbyTopics()).toEqual([topics[0]]);
    expect(observed.at(-2)).toEqual({
      name: topics[0],
      status: REALTIME_STATUS.RECONNECTING,
      standby: true,
    });
    expect(observed.at(-1)).toEqual({
      name: topics[3],
      status: REALTIME_STATUS.RECONNECTING,
      standby: false,
    });
    const promotedStatuses = [];
    const unsubPromoted = registry.subscribe(topics[0], {
      onStatus: (status) =>
        promotedStatuses.push({ status, standby: registry.isStandby(topics[0]) }),
    });
    expect(promotedStatuses.at(-1)).toEqual({ status: REALTIME_STATUS.RECONNECTING, standby: false });
    expect(registry.isStandby(topics[0])).toBe(false);
    expect(registry.isStandby(topics[1])).toBe(true);
    expect(registry.getStandbyTopics()).toEqual([topics[1]]);

    unsubPromoted();
    unsubs.forEach((unsubscribe) => unsubscribe());
    registry.dispose();
  });

  it('marks live only after SUBSCRIBED and resyncs on subscribe', () => {
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const statuses = [];
    const onResync = vi.fn();
    const unsubscribe = registry.subscribe(topic('queue'), {
      events: ['queue.entry.updated'],
      onStatus: (status) => statuses.push(status),
      onResync,
    });
    const channel = client.channels[0];
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.RECONNECTING);
    expect(channel.options.config.private).toBe(true);
    expect(onResync).not.toHaveBeenCalled();

    channel.emitStatus('SUBSCRIBED');
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.LIVE);
    expect(statuses.at(-1)).toBe(REALTIME_STATUS.LIVE);
    expect(onResync).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('reconnects with bounded backoff after CHANNEL_ERROR and resyncs when live again', async () => {
    vi.useFakeTimers();
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const statuses = [];
    const onResync = vi.fn();
    const unsubscribe = registry.subscribe(topic('queue'), {
      onStatus: (status) => statuses.push(status),
      onResync,
    });
    client.channels[0].emitStatus('SUBSCRIBED');
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.LIVE);
    expect(onResync).toHaveBeenCalledTimes(1);

    client.channels[0].emitStatus('CHANNEL_ERROR');
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.RECONNECTING);
    expect(client.channels).toHaveLength(1);

    // First backoff step is 500 ms.
    await vi.advanceTimersByTimeAsync(499);
    expect(client.channels).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(client.channels).toHaveLength(2);
    expect(client.channels[0].unsubscribed).toBe(true);
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.RECONNECTING);

    // Second failure waits 1000 ms.
    client.channels[1].emitStatus('TIMED_OUT');
    await vi.advanceTimersByTimeAsync(999);
    expect(client.channels).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(client.channels).toHaveLength(3);

    client.channels[2].emitStatus('SUBSCRIBED');
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.LIVE);
    expect(onResync).toHaveBeenCalledTimes(2);
    expect(client.channels[2].unsubscribed).toBe(false);
    unsubscribe();
    expect(client.channels[2].unsubscribed).toBe(true);
  });

  it('reports offline without scheduling reconnects while the browser is offline', async () => {
    vi.useFakeTimers();
    const client = createFakeClient();
    let online = true;
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => online });
    const unsubscribe = registry.subscribe(topic('queue'), {});
    client.channels[0].emitStatus('SUBSCRIBED');
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.LIVE);

    online = false;
    client.channels[0].emitStatus('CLOSED');
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.OFFLINE);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(client.channels).toHaveLength(1);
    unsubscribe();
  });

  it('filters events by binding, dedupes ids, drops stale versions, and resyncs on gaps', async () => {
    vi.useFakeTimers();
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const received = [];
    const onResync = vi.fn();
    const unsubscribe = registry.subscribe(topic('queue'), {
      events: ['queue.entry.updated'],
      onEvent: (payload) => received.push(payload),
      onResync,
    });
    const channel = client.channels[0];
    expect(channel.handlerCount('broadcast')).toBe(1);
    expect(channel.handlerCount('postgres_changes')).toBe(0);
    channel.emitStatus('SUBSCRIBED');
    onResync.mockClear();

    // Unrelated event type bound by another subscriber/not requested is ignored.
    channel.emitBroadcast(
      'queue.entry.updated',
      envelope({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0', type: 'queue.entry.called' }),
    );
    expect(received).toHaveLength(0);

    const first = envelope();
    channel.emitBroadcast('queue.entry.updated', first);
    expect(received).toHaveLength(1);

    // Duplicate event id is ignored even if republished.
    channel.emitBroadcast('queue.entry.updated', first);
    expect(received).toHaveLength(1);

    // Older version for the same entity is discarded.
    channel.emitBroadcast(
      'queue.entry.updated',
      envelope({
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
        entity: { ...first.entity, version: 1 },
      }),
    );
    expect(received).toHaveLength(1);

    // Next contiguous version is accepted.
    channel.emitBroadcast(
      'queue.entry.updated',
      envelope({
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
        entity: { ...first.entity, version: 3 },
      }),
    );
    expect(received).toHaveLength(2);
    expect(onResync).not.toHaveBeenCalled();

    // Version gap triggers a debounced resync.
    channel.emitBroadcast(
      'queue.entry.updated',
      envelope({
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
        entity: { ...first.entity, version: 6 },
      }),
    );
    expect(received).toHaveLength(3);
    expect(onResync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(onResync).toHaveBeenCalledTimes(1);

    // Invalid envelopes are ignored.
    channel.emitBroadcast('queue.entry.updated', { bad: true });
    channel.emitBroadcast('queue.entry.updated', envelope({ v: 2 }));
    expect(received).toHaveLength(3);
    unsubscribe();
  });

  it('binds postgres changes only for allowed tables and resyncs on hints', async () => {
    vi.useFakeTimers();
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const onResync = vi.fn();
    const unsubscribe = registry.subscribe(topic('queue'), {
      events: ['queue.entry.updated'],
      postgresChanges: [
        { table: 'queue_entries', event: 'UPDATE' },
        { table: 'patients', event: '*' },
      ],
      onResync,
    });
    const channel = client.channels[0];
    expect(channel.handlerCount('postgres_changes')).toBe(1);
    expect(channel.handlerCount('broadcast')).toBe(1);
    channel.emitStatus('SUBSCRIBED');
    onResync.mockClear();

    channel.emitPostgresChange({ eventType: 'UPDATE', new: { id: 'x' } });
    expect(onResync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(onResync).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('drops channels and reports offline on identity reset', () => {
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const statuses = [];
    registry.subscribe(topic('queue'), { onStatus: (status) => statuses.push(status) });
    const firstChannel = client.channels[0];
    firstChannel.emitStatus('SUBSCRIBED');
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.LIVE);

    registry.resetIdentity();
    expect(firstChannel.unsubscribed).toBe(true);
    expect(statuses.at(-1)).toBe(REALTIME_STATUS.OFFLINE);
    expect(registry.getStatus(topic('queue'))).toBe(REALTIME_STATUS.OFFLINE);
    expect(registry.getActiveTopicCount()).toBe(0);

    // New subscriptions after reset use a fresh channel with clean dedupe state.
    const nextStatuses = [];
    const unsubscribe = registry.subscribe(topic('queue', OTHER_CLINIC_ID), {
      onStatus: (status) => nextStatuses.push(status),
    });
    expect(client.channels).toHaveLength(2);
    expect(registry.getStatus(topic('queue', OTHER_CLINIC_ID))).toBe(REALTIME_STATUS.RECONNECTING);
    unsubscribe();
    registry.dispose();
  });

  it('rebuilds the channel when a second subscriber adds a new event binding', () => {
    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const first = registry.subscribe(topic('queue'), { events: ['queue.entry.updated'] });
    expect(client.channels).toHaveLength(1);
    const second = registry.subscribe(topic('queue'), { events: ['queue.allocation.updated'] });
    expect(client.channels).toHaveLength(2);
    expect(client.channels[0].unsubscribed).toBe(true);
    // Wildcard subscriber collapses bindings into a single broadcast listener.
    const third = registry.subscribe(topic('queue'), { events: ['*'] });
    expect(client.channels).toHaveLength(3);
    expect(client.channels[2].handlerCount('broadcast')).toBe(1);
    first();
    second();
    third();
    expect(client.channels.every((channel) => channel.unsubscribed)).toBe(true);
  });

  it('normalizes event options and ignores invalid topics', () => {
    expect([...normalizeEvents(undefined)]).toEqual(['*']);
    expect([...normalizeEvents('queue.entry.updated')]).toEqual(['queue.entry.updated']);
    expect([...normalizeEvents(['a', 'b', 'a'])]).toEqual(['a', 'b']);

    const client = createFakeClient();
    const registry = createRealtimeRegistry({ getClient: () => client, isOnline: () => true });
    const statuses = [];
    const unsubscribe = registry.subscribe('public:unsafe', {
      onStatus: (status) => statuses.push(status),
    });
    expect(client.channels).toHaveLength(0);
    expect(statuses).toEqual([REALTIME_STATUS.OFFLINE]);
    unsubscribe();
    // Doctor topic pattern is accepted.
    const doctorUnsub = registry.subscribe(topic(`doctor:${DOCTOR_ID}`), {});
    expect(client.channels).toHaveLength(1);
    doctorUnsub();
    registry.dispose();
  });
});
