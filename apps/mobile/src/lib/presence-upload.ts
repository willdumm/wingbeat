/**
 * Sending the presence module's queue (lib/presence.ts runs it; here with the module and the
 * clock as arguments, so Jest can run it without the native module).
 *
 * - Events leave the queue only once the server has them, a batch at a time, oldest first.
 * - as_of is taken before the first batch and sent only with the batch that empties the queue
 *   (an empty one after a full one): every event the module had recorded by then has been sent.
 * - A batch the server refuses as invalid (400) is split until the event it refuses is found;
 *   that one is dropped (counted in lastUpload.rejected), so it can't hold up the rest. When it
 *   refuses every event of a batch, the fault isn't the events (an older server, say): nothing
 *   is dropped, and the upload fails.
 * - After a failure the next event-driven upload waits (30 s, doubling to 15 min); the app
 *   coming to the front, or Upload Now, tries at once.
 * - The beacons are refreshed from the server only on those forced uploads, after the queue.
 */
import { ApiHttpError, type ApiClient } from '@wingbeat/core/api/client';
import { getPresenceConfig, MAX_PRESENCE_BATCH, uploadPresenceEvents } from '@wingbeat/core/api/presence';
import type { PresenceStatus, PresenceUploadInfo, RecordedPresenceEvent, PresenceConfig } from '../../modules/wingbeat-presence';
import { presenceConfig, presenceConfigChanged } from './presence-log';

export type ClientFor = (accountId: string) => Promise<ApiClient | null>;

/** The part of the module the upload uses. */
export interface PresenceQueue {
  getStatus(): Promise<PresenceStatus>;
  configure(config: PresenceConfig): Promise<void>;
  peekQueue(limit: number): Promise<RecordedPresenceEvent[]>;
  removeFromQueue(ids: string[]): Promise<number>;
  noteUpload(info: PresenceUploadInfo): Promise<void>;
}

const FIRST_BACKOFF = 30;
const MAX_BACKOFF = 15 * 60;

export interface PresenceUploader {
  /**
   * Sends the queue. With nothing queued it sends nothing, unless `always` (the app came to the
   * front, or Upload Now): then an empty batch still records how far the record reaches. Asked
   * for while one runs, it runs once more after it (forced if any of the asks was), and the
   * promise covers that run.
   */
  upload(clientFor: ClientFor, always?: boolean): Promise<void>;
  /** Called after each upload attempt (the test page refreshes its status). */
  subscribe(listener: () => void): () => void;
}

export function createPresenceUploader(p: PresenceQueue, now: () => number = () => Date.now() / 1000): PresenceUploader {
  let running: Promise<void> | null = null;
  let queued: { always: boolean; clientFor: ClientFor; promise: Promise<void> } | null = null;
  let failures = 0;
  let retryAt = 0;
  const listeners = new Set<() => void>();

  const runOnce = async (clientFor: ClientFor, always: boolean) => {
    const info = await sendQueue(p, clientFor, always, now).catch(
      (err: unknown): PresenceUploadInfo => ({ t: now(), error: errorText(err) }));
    if (info?.error) {
      failures += 1;
      retryAt = now() + presenceRetryDelay(failures);
    } else if (info) {
      failures = 0;
      retryAt = 0;
    }
    if (info) await p.noteUpload(info);
    for (const l of listeners) l();
  };

  const upload = (clientFor: ClientFor, always = false): Promise<void> => {
    if (!running) {
      if (!always && now() < retryAt) return Promise.resolve();
      running = runOnce(clientFor, always).finally(() => { running = null; });
      return running;
    }
    if (queued) {
      queued.always ||= always;
      queued.clientFor = clientFor;
      return queued.promise;
    }
    const q = { always, clientFor, promise: Promise.resolve() };
    q.promise = running.catch(() => {}).then(() => {
      queued = null;
      return upload(q.clientFor, q.always);
    });
    queued = q;
    return q.promise;
  };

  return {
    upload,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** One upload: what it did for lastUpload, or null when there was nothing to do. */
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The wait before the next event-driven upload after `failures` failures in a row, in seconds. */
export const presenceRetryDelay = (failures: number) => Math.min(FIRST_BACKOFF * 2 ** (failures - 1), MAX_BACKOFF);

async function sendQueue(p: PresenceQueue, clientFor: ClientFor, always: boolean, now: () => number): Promise<PresenceUploadInfo | null> {
  const status = await p.getStatus();
  // Switched off, the events it recorded before still go to the account they were for.
  if (!status.accountId || !status.host) return null;
  const force = always && !!status.enabled;
  if (!force && !status.queueSize) return null;
  const t = now();
  let sent = 0;
  let stored = 0;
  let rejected = 0;
  try {
    const client = await clientFor(status.accountId);
    if (!client) return { t, error: 'The account it uploads to is signed out.' };
    const asOf = now();
    let left = Infinity;
    for (let first = true; ; first = false) {
      const events = await p.peekQueue(MAX_PRESENCE_BATCH);
      if (!events.length && first && !force) break;
      // Short (or empty, after a full one): this batch empties the queue, so it carries as_of.
      const last = events.length < MAX_PRESENCE_BATCH;
      const r = await sendBatch(client, events, last ? asOf : undefined);
      const remaining = await p.removeFromQueue([...r.done]);
      sent += events.length;
      stored += r.stored;
      rejected += r.rejected;
      if (last) break;
      if (remaining >= left) throw new Error('The queue isn’t getting shorter.');
      left = remaining;
    }
    if (force) {
      const next = presenceConfig(status.accountId, status.host, await getPresenceConfig(client));
      if (presenceConfigChanged(status, next)) await p.configure(next);
    }
    return { t, sent, stored, ...(rejected ? { rejected } : {}) };
  } catch (err) {
    return { t, sent, stored, ...(rejected ? { rejected } : {}), error: errorText(err) };
  }
}

/**
 * Sends `events`, with `asOf` if given. Refused as invalid (400), it sends them again in parts
 * without it, halving until each refused event is alone, and drops those; then as_of goes on
 * its own. Answers the IDs done with (stored or dropped).
 */
async function sendBatch(client: ApiClient, events: RecordedPresenceEvent[], asOf: number | undefined): Promise<BatchResult> {
  try {
    const res = await uploadPresenceEvents(client, { ...(asOf !== undefined ? { as_of: asOf } : {}), events });
    return { done: new Set(events.map((e) => e.id)), stored: res.stored, rejected: 0 };
  } catch (err) {
    if (!isRefusal(err) || !events.length) throw err;
  }
  const r = await sendParts(client, events);
  if (r.rejected === events.length) throw new Error('The server refused every event in the batch.');
  if (asOf !== undefined) await uploadPresenceEvents(client, { as_of: asOf, events: [] });
  return r;
}

interface BatchResult { done: Set<string>; stored: number; rejected: number }

const isRefusal = (err: unknown) => err instanceof ApiHttpError && err.status === 400;

async function sendParts(client: ApiClient, events: RecordedPresenceEvent[]): Promise<BatchResult> {
  try {
    const res = await uploadPresenceEvents(client, { events });
    return { done: new Set(events.map((e) => e.id)), stored: res.stored, rejected: 0 };
  } catch (err) {
    if (!isRefusal(err)) throw err;
    if (events.length === 1) return { done: new Set([events[0].id]), stored: 0, rejected: 1 };
  }
  const half = Math.ceil(events.length / 2);
  const a = await sendParts(client, events.slice(0, half));
  const b = await sendParts(client, events.slice(half));
  return { done: new Set([...a.done, ...b.done]), stored: a.stored + b.stored, rejected: a.rejected + b.rejected };
}
