import { ApiHttpError, type ApiClient } from '@wingbeat/core/api/client';
import { MAX_PRESENCE_BATCH, type PresenceEventsRequest } from '@wingbeat/core/api/presence';
import { createPresenceUploader, MAX_REFUSED_PER_BATCH, presenceRetryDelay, type PresenceQueue } from '@/lib/presence-upload';
import type { PresenceConfig, PresenceStatus, PresenceUploadInfo, RecordedPresenceEvent } from '../modules/wingbeat-presence';

const server = { uuid: 'e60148f5-4500-475d-a19a-8e46a25506f3', major: 1, beacons: [] };

/** The module's queue in memory (the native module can't run under Jest). */
class FakeQueue implements PresenceQueue {
  queue: RecordedPresenceEvent[] = [];
  notes: PresenceUploadInfo[] = [];
  configured: PresenceConfig[] = [];
  status: PresenceStatus = { supported: true, enabled: true, accountId: 'acct', host: 'h.example', ...server, beacons: [] };
  add(n: number, kind: RecordedPresenceEvent['kind'] = 'location') {
    const start = this.queue.length;
    for (let i = 0; i < n; i++) this.queue.push({ id: `e${start + i}`, kind, t: 100 + i });
  }
  async getStatus() { return { ...this.status, queueSize: this.queue.length }; }
  async configure(c: PresenceConfig) { this.configured.push(c); }
  async peekQueue(limit: number) { return this.queue.slice(0, limit); }
  async removeFromQueue(ids: string[]) {
    const gone = new Set(ids);
    this.queue = this.queue.filter((e) => !gone.has(e.id));
    return this.queue.length;
  }
  async noteUpload(info: PresenceUploadInfo) { this.notes.push(info); }
}

/**
 * A client whose POST /api/presence/events records each body it stores, failing as `fail` says;
 * `requests` counts every POST, stored or not.
 */
function fakeClient(fail: (body: PresenceEventsRequest) => Error | null = () => null, onWrite = () => {}) {
  const posts: PresenceEventsRequest[] = [];
  const counts = { requests: 0 };
  const client = {
    get: async () => server,
    write: async (_m: string, _path: string, body: PresenceEventsRequest) => {
      counts.requests += 1;
      onWrite();
      const err = fail(body);
      if (err) throw err;
      posts.push(body);
      return { ok: true, stored: body.events.length };
    },
  } as unknown as ApiClient;
  return { client, posts, counts, clientFor: async () => client };
}

/** The server's 400 for the first event of the body `bad` picks, as its validator words it. */
const refuseWhere = (bad: (e: RecordedPresenceEvent) => boolean) => (b: PresenceEventsRequest) => {
  const i = b.events.findIndex((e) => bad(e as RecordedPresenceEvent));
  return i < 0 ? null : new ApiHttpError('/api/presence/events', 400, `events.${i}.kind: Invalid option`);
};

test('a long queue goes in batches; only the last carries as_of, taken before the first', async () => {
  const q = new FakeQueue();
  q.add(MAX_PRESENCE_BATCH + 3);
  let clock = 1000;
  // The clock moves on with each request: as_of is still the time before the first one.
  const { posts, clientFor } = fakeClient(undefined, () => { clock += 60; });
  await createPresenceUploader(q, () => clock).upload(clientFor);
  expect(posts.map((b) => [b.events.length, b.as_of])).toEqual([[MAX_PRESENCE_BATCH, undefined], [3, 1000]]);
  expect(q.queue).toEqual([]);
  expect(q.notes).toEqual([{ t: 1000, sent: MAX_PRESENCE_BATCH + 3, stored: MAX_PRESENCE_BATCH + 3 }]);
  expect(q.configured).toEqual([]);
});

test.each([1, 2])('a queue of exactly %i full batches still ends with as_of (an empty batch)', async (n) => {
  const q = new FakeQueue();
  q.add(n * MAX_PRESENCE_BATCH);
  const { posts, clientFor } = fakeClient();
  await createPresenceUploader(q, () => 7).upload(clientFor);
  expect(posts.map((b) => [b.events.length, b.as_of])).toEqual([
    ...Array.from({ length: n }, () => [MAX_PRESENCE_BATCH, undefined]), [0, 7],
  ]);
  expect(q.queue).toEqual([]);
});

test('forced with an empty queue, it still sends as_of, then refreshes the beacons', async () => {
  const q = new FakeQueue();
  const { posts, clientFor } = fakeClient();
  await createPresenceUploader(q, () => 5).upload(clientFor, true);
  expect(posts).toEqual([{ as_of: 5, events: [] }]);
  expect(q.configured).toEqual([]); // the same configuration: nothing to change
  // Switched off, nothing is forced, but what's queued still goes.
  q.status.enabled = false;
  await createPresenceUploader(q, () => 6).upload(clientFor, true);
  expect(posts).toHaveLength(1);
  q.add(2);
  await createPresenceUploader(q, () => 7).upload(clientFor, true);
  expect([posts[1].as_of, posts[1].events.map((e) => e.id)]).toEqual([7, ['e0', 'e1']]);
  expect(q.queue).toEqual([]);
});

test('a failed upload keeps the events and waits before the next event-driven try; a forced one goes at once', async () => {
  const q = new FakeQueue();
  q.add(3);
  let clock = 1000;
  let down = true;
  const { posts, clientFor } = fakeClient(() => (down ? new Error('offline') : null));
  const u = createPresenceUploader(q, () => clock);
  await u.upload(clientFor);
  expect(q.queue).toHaveLength(3);
  expect(q.notes.at(-1)).toMatchObject({ error: 'offline' });
  down = false;
  clock += 10;
  await u.upload(clientFor); // within the 30 s wait: skipped
  expect(posts).toHaveLength(0);
  clock += 30;
  await u.upload(clientFor);
  expect(posts).toHaveLength(1);
  expect(q.queue).toEqual([]);
  // Upload Now ignores the wait.
  down = true;
  q.add(1);
  await u.upload(clientFor);
  await u.upload(clientFor, true);
  expect(q.notes.filter((n) => n.error)).toHaveLength(3);
});

test('the wait doubles with each failure in a row, up to 15 minutes, and a success resets it', async () => {
  expect([1, 2, 3, 6, 7, 20].map(presenceRetryDelay)).toEqual([30, 60, 120, 900, 900, 900]);
  const q = new FakeQueue();
  q.add(1);
  let clock = 0;
  let down = true;
  const { clientFor } = fakeClient(() => (down ? new Error('offline') : null));
  const u = createPresenceUploader(q, () => clock);
  const tries = () => q.notes.length;
  await u.upload(clientFor); // failure 1: wait 30 s
  clock = 29; await u.upload(clientFor);
  expect(tries()).toBe(1);
  clock = 30; await u.upload(clientFor); // failure 2: wait 60 s
  clock = 89; await u.upload(clientFor);
  expect(tries()).toBe(2);
  down = false;
  clock = 90; await u.upload(clientFor); // success: no wait
  expect(q.notes.at(-1)).not.toHaveProperty('error');
  down = true;
  q.add(1);
  clock = 91; await u.upload(clientFor); // failure 1 again: 30 s
  clock = 121; await u.upload(clientFor);
  expect(tries()).toBe(5);
});

test('a module that fails still ends in a noted error and the wait', async () => {
  const q = new FakeQueue();
  q.add(1);
  q.getStatus = async () => { throw new Error('native'); };
  const u = createPresenceUploader(q, () => 1);
  await u.upload(fakeClient().clientFor);
  expect(q.notes).toEqual([{ t: 1, error: 'native' }]);
});

const teleport = 'teleport' as never;

test('an event the server refuses is dropped, and the rest of its batch still goes', async () => {
  const q = new FakeQueue();
  q.add(5);
  q.queue[1] = { ...q.queue[1], kind: teleport };
  q.queue[3] = { ...q.queue[3], kind: teleport };
  const { posts, counts, clientFor } = fakeClient(refuseWhere((e) => e.kind === teleport));
  await createPresenceUploader(q, () => 9).upload(clientFor);
  expect(posts).toEqual([{ as_of: 9, events: ['e0', 'e2', 'e4'].map((id) => expect.objectContaining({ id })) }]);
  expect(counts.requests).toBe(3); // one refused per bad event, then the rest
  expect(q.queue).toEqual([]);
  expect(q.notes).toEqual([{ t: 9, sent: 5, stored: 3, rejected: 2, rejectedIds: ['e1', 'e3'], rejectedError: 'events.2.kind: Invalid option' }]);
});

test('a queue of one event the server refuses: it is dropped, not kept forever', async () => {
  const q = new FakeQueue();
  q.add(1, teleport);
  const { posts, clientFor } = fakeClient(refuseWhere((e) => e.kind === teleport));
  await createPresenceUploader(q, () => 4).upload(clientFor);
  expect(posts).toEqual([{ as_of: 4, events: [] }]);
  expect(q.queue).toEqual([]);
  expect(q.notes.at(-1)).toMatchObject({ rejected: 1, rejectedIds: ['e0'] });
});

test.each([
  ['every event of a batch', 4, /refused every event of a batch/, 4],
  ['more than the limit', 30, /refused more than 10 events/, MAX_REFUSED_PER_BATCH + 1],
])('a server that refuses %s drops nothing, and stops asking', async (_what, n, error, requests) => {
  const q = new FakeQueue();
  q.add(n);
  const { posts, counts, clientFor } = fakeClient(refuseWhere(() => true));
  await createPresenceUploader(q, () => 3).upload(clientFor);
  expect(posts).toEqual([]);
  expect(counts.requests).toBe(requests);
  expect(q.queue).toHaveLength(n);
  expect(q.notes.at(-1)).not.toHaveProperty('rejected');
  expect(q.notes.at(-1)?.error).toMatch(error);
});

test('a 400 that names no event (a proxy, or as_of) drops nothing', async () => {
  const q = new FakeQueue();
  q.add(3);
  const { counts, clientFor } = fakeClient(() => new ApiHttpError('/api/presence/events', 400, 'as_of: Too big'));
  await createPresenceUploader(q, () => 3).upload(clientFor);
  expect(counts.requests).toBe(1);
  expect(q.queue).toHaveLength(3);
  expect(q.notes.at(-1)?.error).toBe('as_of: Too big');
});

test('a server error after a refusal keeps the whole batch, the refused event too', async () => {
  const q = new FakeQueue();
  q.add(3);
  q.queue[0] = { ...q.queue[0], kind: teleport };
  const { clientFor } = fakeClient((b) => refuseWhere((e) => e.kind === teleport)(b) ?? new ApiHttpError('/api/presence/events', 500, 'Internal Server Error'));
  await createPresenceUploader(q, () => 3).upload(clientFor);
  expect(q.queue.map((e) => e.id)).toEqual(['e0', 'e1', 'e2']);
  expect(q.notes.at(-1)).toMatchObject({ error: 'Internal Server Error' });
  expect(q.notes.at(-1)).not.toHaveProperty('rejected');
});

test('a queue that doesn’t get shorter stops the upload', async () => {
  const q = new FakeQueue();
  q.add(MAX_PRESENCE_BATCH);
  q.removeFromQueue = async () => q.queue.length; // the module keeps them
  const { counts, clientFor } = fakeClient();
  await createPresenceUploader(q, () => 3).upload(clientFor);
  expect(counts.requests).toBe(2);
  expect(q.notes.at(-1)?.error).toMatch(/isn’t getting shorter/);
});

test('a module that can’t note the upload still tells the listeners', async () => {
  const q = new FakeQueue();
  q.add(1);
  q.noteUpload = async () => { throw new Error('native'); };
  const u = createPresenceUploader(q, () => 1);
  const heard = jest.fn();
  u.subscribe(heard);
  await expect(u.upload(fakeClient().clientFor)).rejects.toThrow('native');
  expect(heard).toHaveBeenCalledTimes(1);
});

test('asked again while one runs: one more run after it, forced if any ask was, and the promise covers it', async () => {
  const q = new FakeQueue();
  q.add(1);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const { client, posts } = fakeClient();
  const clientFor = async () => { await gate; return client; };
  const u = createPresenceUploader(q, () => 1);
  const first = u.upload(clientFor);
  const second = u.upload(clientFor);
  const third = u.upload(clientFor, true);
  expect(third).toBe(second);
  release();
  await first;
  await second;
  // The first sent the event; the rerun was forced, so it sent an empty batch with as_of.
  expect(posts).toEqual([{ as_of: 1, events: [{ id: 'e0', kind: 'location', t: 100 }] }, { as_of: 1, events: [] }]);
});

test('signed out: nothing sent, the error noted', async () => {
  const q = new FakeQueue();
  q.add(1);
  await createPresenceUploader(q, () => 1).upload(async () => null);
  expect(q.queue).toHaveLength(1);
  expect(q.notes).toEqual([{ t: 1, error: 'The account it uploads to is signed out.' }]);
});
