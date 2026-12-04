import { ApiHttpError, type ApiClient } from '@wingbeat/core/api/client';
import { MAX_PRESENCE_BATCH, type PresenceEventsRequest } from '@wingbeat/core/api/presence';
import { createPresenceUploader, presenceRetryDelay, type PresenceQueue } from '@/lib/presence-upload';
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

/** A client whose POST /api/presence/events records each body, failing as `fail` says. */
function fakeClient(fail: (body: PresenceEventsRequest) => Error | null = () => null) {
  const posts: PresenceEventsRequest[] = [];
  const client = {
    get: async () => server,
    write: async (_m: string, _path: string, body: PresenceEventsRequest) => {
      const err = fail(body);
      if (err) throw err;
      posts.push(body);
      return { ok: true, stored: body.events.length };
    },
  } as unknown as ApiClient;
  return { client, posts, clientFor: async () => client };
}

test('a long queue goes in batches; only the last carries as_of, taken before the first', async () => {
  const q = new FakeQueue();
  q.add(MAX_PRESENCE_BATCH + 3);
  let clock = 1000;
  const { posts, clientFor } = fakeClient();
  await createPresenceUploader(q, () => clock++).upload(clientFor);
  expect(posts.map((b) => [b.events.length, b.as_of])).toEqual([[MAX_PRESENCE_BATCH, undefined], [3, 1002]]); // 1000: the backoff check, 1001: lastUpload's t, 1002: as_of
  expect(q.queue).toEqual([]);
  expect(q.notes).toEqual([{ t: 1001, sent: MAX_PRESENCE_BATCH + 3, stored: MAX_PRESENCE_BATCH + 3 }]);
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

test('an event the server refuses is dropped, and the rest of its batch still goes', async () => {
  const q = new FakeQueue();
  q.add(5);
  q.queue[3] = { ...q.queue[3], kind: 'teleport' as never };
  const { posts, clientFor } = fakeClient((b) => (b.events.some((e) => e.kind === ('teleport' as never)) ? new ApiHttpError('/api/presence/events', 400, 'bad kind') : null));
  await createPresenceUploader(q, () => 9).upload(clientFor);
  expect(posts.flatMap((b) => b.events.map((e) => e.id)).sort()).toEqual(['e0', 'e1', 'e2', 'e4']);
  expect(posts.filter((b) => b.as_of !== undefined)).toHaveLength(1);
  expect(posts.at(-1)?.as_of).toBe(9);
  expect(q.queue).toEqual([]);
  expect(q.notes).toEqual([{ t: 9, sent: 5, stored: 4, rejected: 1 }]);
});

test('a batch refused whole drops nothing: the fault is the server, not the events', async () => {
  const q = new FakeQueue();
  q.add(4);
  const { posts, clientFor } = fakeClient((b) => (b.events.length ? new ApiHttpError('/api/presence/events', 400, 'unknown kind') : null));
  await createPresenceUploader(q, () => 3).upload(clientFor);
  expect(posts).toEqual([]);
  expect(q.queue).toHaveLength(4);
  expect(q.notes.at(-1)?.error).toMatch(/refused every event/);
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
