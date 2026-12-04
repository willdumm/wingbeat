/**
 * Passive matching's data-collection test (docs/mobile-app-plan.md, Decision 5, "Iteration 1"):
 * uploading what the presence module (modules/wingbeat-presence) queued, to the account it was
 * switched on for (lib/presence-upload.ts), and describing its events for the test page
 * (settings/presence.tsx, lib/presence-log.ts).
 *
 * The module writes each event to disk first; this sends the queue whenever JS runs: at launch
 * (a background relaunch for a beacon event too), when the app comes to the front, and soon
 * after each new event while it's running (location updates keep it running near a beacon).
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { presence } from '../../modules/wingbeat-presence';
import { useAccounts } from './accounts-context';
import { createPresenceUploader, type ClientFor } from './presence-upload';

export { presence };
export * from './presence-log';

const uploader = presence ? createPresenceUploader(presence) : null;

/** Sends the module's queue (presence-upload.ts's upload); nothing where there's no module. */
export const uploadPresence = (clientFor: ClientFor, always = false): Promise<void> =>
  uploader ? uploader.upload(clientFor, always) : Promise.resolve();

/** Calls `listener` after each upload attempt; answers the unsubscribe. */
export const onPresenceUpload = (listener: () => void): (() => void) =>
  uploader ? uploader.subscribe(listener) : () => {};

/** Uploads at launch, when the app comes to the front, and after new events (root layout). */
export function usePresenceUploader() {
  const { clientFor, loaded } = useAccounts();
  const clientForRef = useRef(clientFor);
  clientForRef.current = clientFor;
  useEffect(() => {
    const p = presence;
    if (!p || !loaded) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A forced kick still pending stays forced when an event's kick replaces its timer.
    let pendingAlways = false;
    const kick = (always: boolean) => {
      clearTimeout(timer);
      pendingAlways ||= always;
      timer = setTimeout(() => {
        const forced = pendingAlways;
        pendingAlways = false;
        uploadPresence((id) => clientForRef.current(id), forced).catch(() => {});
      }, pendingAlways ? 0 : 1500);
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
