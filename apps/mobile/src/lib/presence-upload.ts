/**
 * Sending the presence module's queue (lib/presence.ts runs it; here with the module and the
 * clock as arguments, so Jest can run it without the native module).
 *
 * - Events leave the queue only once the server has them, a batch at a time, oldest first.
 * - as_of is taken before the first batch and sent only with the batch that empties the queue
 *   (an empty one after a full one): every event the module had recorded by then has been sent.
 * - A batch the server refuses as invalid (400) names the event it refuses (`events.<i>.…`):
 *   that one is dropped, so it can't hold up the rest, and the batch is sent again without it.
 *   lastUpload records the dropped IDs and the server's reason. A 400 that names no event, or
 *   one that refuses every event of a batch of more than one, or more than
 *   MAX_REFUSED_PER_BATCH of them, isn't about the events (an older server, a proxy): nothing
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
/** More refused events than this in one batch is taken as the server's fault, not theirs. */
export const MAX_REFUSED_PER_BATCH = 10;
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
    try {
      if (info) await p.noteUpload(info);
    } finally {
      for (const l of listeners) l();
    }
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

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The wait before the next event-driven upload after `failures` failures in a row, in seconds. */
export const presenceRetryDelay = (failures: number) => Math.min(FIRST_BACKOFF * 2 ** (failures - 1), MAX_BACKOFF);

/** One upload: what it did for lastUpload, or null when there was nothing to do. */
async function sendQueue(p: PresenceQueue, clientFor: ClientFor, always: boolean, now: () => number): Promise<PresenceUploadInfo | null> {
  const status = await p.getStatus();
  // Switched off, the events it recorded before still go to the account they were for.
  if (!status.accountId || !status.host) return null;
  const force = always && !!status.enabled;
  if (!force && !status.queueSize) return null;
  const t = now();
  let sent = 0;
  let stored = 0;
  const rejectedIds: string[] = [];
  let rejectedError: string | undefined;
  const result = (): PresenceUploadInfo => ({
    t, sent, stored,
    ...(rejectedIds.length ? { rejected: rejectedIds.length, rejectedIds, rejectedError } : {}),
  });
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
      rejectedIds.push(...r.rejectedIds);
      rejectedError = r.rejectedError ?? rejectedError;
      if (last) break;
      if (remaining >= left) throw new Error('The queue isn’t getting shorter.');
      left = remaining;
    }
    if (force) {
      const next = presenceConfig(status.accountId, status.host, await getPresenceConfig(client));
      if (presenceConfigChanged(status, next)) await p.configure(next);
    }
    return result();
  } catch (err) {
    return { ...result(), error: errorText(err) };
  }
}

/**
 * Sends `events`, with `asOf` if given. While the server refuses one it names, sends them again
 * without it (see the file comment for when it gives up instead). Answers the IDs done with:
 * all of them, stored or dropped. Throws, dropping nothing, when it gives up.
 */
async function sendBatch(client: ApiClient, events: RecordedPresenceEvent[], asOf: number | undefined): Promise<BatchResult> {
  let rest = events;
  const rejectedIds: string[] = [];
  let rejectedError: string | undefined;
  for (;;) {
    try {
      const res = await uploadPresenceEvents(client, { ...(asOf !== undefined ? { as_of: asOf } : {}), events: rest });
      return { done: new Set(events.map((e) => e.id)), stored: res.stored, rejectedIds, rejectedError };
    } catch (err) {
      const i = refusedIndex(err, rest.length);
      if (i === null) throw err;
      if (rejectedIds.length >= MAX_REFUSED_PER_BATCH) {
        throw new Error(`The server refused more than ${MAX_REFUSED_PER_BATCH} events of a batch (${errorText(err)}); none dropped.`);
      }
      if (events.length > 1 && rejectedIds.length === events.length - 1) {
        throw new Error(`The server refused every event of a batch (${errorText(err)}); none dropped.`);
      }
      rejectedIds.push(rest[i].id);
      rejectedError = errorText(err);
      rest = rest.filter((_, j) => j !== i);
    }
  }
}

interface BatchResult { done: Set<string>; stored: number; rejectedIds: string[]; rejectedError?: string }

/**
 * The index of the event a 400 refuses, or null. The server's validator names the first field
 * it refuses by its path (`events.3.kind: …`, src/index.ts's valid()).
 */
function refusedIndex(err: unknown, count: number): number | null {
  if (!(err instanceof ApiHttpError) || err.status !== 400) return null;
  const m = /^events\.(\d+)[.:]/.exec(err.serverError ?? '');
  const i = m ? Number(m[1]) : NaN;
  return i < count ? i : null;
}
