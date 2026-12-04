/**
 * Passive matching's data-collection test (docs/mobile-app-plan.md, Decision 5, "Iteration 1"):
 * uploading what the presence module (modules/wingbeat-presence) queued, to the account it was
 * switched on for, and describing its events for the test page (settings/presence.tsx).
 *
 * The module writes each event to disk first; this sends the queue whenever JS runs: at launch
 * (a background relaunch for a beacon event too), when the app comes to the front, and soon
 * after each new event while it's running (location updates keep it running near a beacon).
 * Events leave the queue only once the server has them.
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getPresenceConfig, MAX_PRESENCE_BATCH, uploadPresenceEvents } from '@wingbeat/core/api/presence';
import { presence, type RecordedPresenceEvent } from '../../modules/wingbeat-presence';
import { useAccounts } from './accounts-context';
import { presenceConfig, presenceConfigChanged } from './presence-log';

export { presence };
export * from './presence-log';

type ClientFor = (accountId: string) => Promise<ApiClient | null>;

let running: Promise<void> | null = null;
// Asked for while one ran: it may have missed the newest events, so one more runs after it.
let again = false;

/**
 * Sends the queue in batches, after refreshing the beacons from the server. With nothing queued
 * it sends nothing, unless `always` (the app came to the front, or Upload Now): then an empty
 * batch still records how far the phone's record reaches (as_of).
 */
export function uploadPresence(clientFor: ClientFor, always = false): Promise<void> {
  const p = presence;
  if (!p) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = runUpload(p, clientFor, always).finally(() => {
    running = null;
    if (again) {
      again = false;
      uploadPresence(clientFor).catch(() => {});
    }
  });
  return running;
}

async function runUpload(p: NonNullable<typeof presence>, clientFor: ClientFor, always: boolean): Promise<void> {
  const status = await p.getStatus();
  if (!status.enabled || !status.accountId || !status.host) return;
  if (!always && !status.queueSize) return;
  const t = Date.now() / 1000;
  const client = await clientFor(status.accountId);
  if (!client) {
    await p.noteUpload({ t, error: 'The account it uploads to is signed out.' });
    return;
  }
  try {
    const next = presenceConfig(status.accountId, status.host, await getPresenceConfig(client));
    if (presenceConfigChanged(status, next)) await p.configure(next);
    let sent = 0;
    let stored = 0;
    for (let first = true; ; first = false) {
      const events: RecordedPresenceEvent[] = await p.peekQueue(MAX_PRESENCE_BATCH);
      if (!events.length && !(first && always)) break;
      const res = await uploadPresenceEvents(client, { as_of: Date.now() / 1000, events });
      await p.removeFromQueue(events.map((e) => e.id));
      sent += events.length;
      stored += res.stored;
      if (events.length < MAX_PRESENCE_BATCH) break;
    }
    await p.noteUpload({ t, sent, stored });
  } catch (err) {
    await p.noteUpload({ t, error: err instanceof Error ? err.message : String(err) });
  }
}

/** Uploads at launch, when the app comes to the front, and after new events (root layout). */
export function usePresenceUploader() {
  const { clientFor, loaded } = useAccounts();
  const clientForRef = useRef(clientFor);
  clientForRef.current = clientFor;
  useEffect(() => {
    const p = presence;
    if (!p || !loaded) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const kick = (always: boolean) => {
      clearTimeout(timer);
      timer = setTimeout(() => { uploadPresence((id) => clientForRef.current(id), always).catch(() => {}); }, always ? 0 : 1500);
    };
    kick(true);
    const changes = p.addListener('onChange', () => kick(false));
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') kick(true); });
    return () => {
      clearTimeout(timer);
      changes.remove();
      app.remove();
    };
  }, [loaded]);
}
