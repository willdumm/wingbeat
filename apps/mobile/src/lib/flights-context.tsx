/**
 * The active account's flight store (flight-cache.ts) for the screens: its cached copy as
 * soon as it's read, refreshed while the app is in the foreground on the dashboard's
 * adaptive schedule (core's nextLivePoll) and at once on return to the foreground, and, as
 * the dashboard does, again 15 seconds after a new fix whose place name the server was still
 * looking up. It refreshes only when the handshake is 'ok'; otherwise the cached copy is all
 * there is.
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import type { EffectiveFlight } from '@wingbeat/core/flight-edits';
import type { FlightStore, RefreshResult } from '@wingbeat/core/flight-store';
import { activeTrackers, nextLivePoll, trackerLiveData } from '@wingbeat/core/live';
import { SPEED_THRESHOLD_KMH } from '@wingbeat/core/regions';
import { useAccounts } from './accounts-context';
import { useBootstrap } from './bootstrap-context';
import { accountFlightStore, staleFlightCacheKeys } from './flight-cache';
import { staleAccountPrefKeys } from './prefs';
import { removeStored } from './stored-state';

interface FlightsValue {
  /** null without an active account, or until its cached copy has been read. */
  store: FlightStore | null;
  /** The last refresh's live data (the status cards'); null before the first. */
  lastRefresh: RefreshResult | null;
  /** Bumped whenever the store's flights may have changed, for screens to re-read them. */
  generation: number;
  /** Refreshes now (pull to refresh), restarting the schedule; resolves when it's done. */
  refresh: () => Promise<void>;
  /** Drops the cached copy and downloads it all again (Settings → Storage's "Clear Flight Cache", as the web's). */
  clearCache: () => Promise<void>;
}

const FlightsContext = createContext<FlightsValue>({ store: null, lastRefresh: null, generation: 0, refresh: async () => {}, clearCache: async () => {} });

export function FlightsProvider({ children }: { children: ReactNode }) {
  const { loaded, accounts, active, client } = useAccounts();
  const { bootstrap, handshake } = useBootstrap();
  const [store, setStore] = useState<FlightStore | null>(null);
  const [lastRefresh, setLastRefresh] = useState<RefreshResult | null>(null);
  const [generation, setGeneration] = useState(0);
  const poller = useRef<(() => Promise<void>) | null>(null);
  const refresh = useMemo(() => async () => { await poller.current?.(); }, []);
  const clearCache = useMemo(() => async () => {
    store?.clearCache();
    await poller.current?.();
  }, [store]);

  // Drops the cached copies and the settings (prefs.ts) no account reads any more.
  useEffect(() => {
    if (!loaded) return;
    Storage.getAllKeys()
      .then((keys) => removeStored([...staleFlightCacheKeys(keys, accounts), ...staleAccountPrefKeys(keys, accounts)]))
      .catch(() => {});
  }, [loaded, accounts]);

  const accountKey = active ? `${active.host}.${active.user.id}` : null;
  useEffect(() => {
    setStore(null);
    setLastRefresh(null);
    if (!active || !client) return;
    const s = accountFlightStore(Storage, client, active.host, active.user.id);
    let current = true;
    const unsubscribe = s.onChange(() => setGeneration((g) => g + 1));
    Promise.resolve(s.init()).then(() => { if (current) setStore(s); });
    return () => { current = false; unsubscribe(); };
  }, [accountKey, client]);

  // Keyed by the ids, so a bootstrap reloaded on return to the foreground doesn't restart the
  // poll. The poll reads only the ids (trackerLiveData), so the rest going stale here is fine.
  const onTrackers = activeTrackers(bootstrap?.trackers ?? []);
  const trackerIdsKey = onTrackers.map((t) => t.id).join(',');
  const trackers = useMemo(() => onTrackers, [trackerIdsKey]);
  useEffect(() => { if (store && bootstrap) store.setPilots(bootstrap.pilots); }, [store, bootstrap]);

  useEffect(() => {
    if (!store || handshake !== 'ok') return;
    const ids = trackers.map((t) => t.id);
    let timer: ReturnType<typeof setTimeout> | null = null;
    let geocodeTimer: ReturnType<typeof setTimeout> | null = null;
    let lastKnownGarminTime: number | null = null;
    let stopped = false;

    const stop = () => {
      if (timer) clearTimeout(timer);
      if (geocodeTimer) clearTimeout(geocodeTimer);
      timer = geocodeTimer = null;
    };
    const poll = async () => {
      stop();
      const before = trackerLiveData(trackers, store.getRaw, null);
      let result: RefreshResult | null = null;
      try { result = await store.refresh(ids); } catch { /* the next poll tries again */ }
      if (stopped) return;
      if (result) setLastRefresh(result);
      const live = trackerLiveData(trackers, store.getRaw, result);
      // The place name follows the fix: fetch it once the server has had time to look it up.
      const newFix = ids.some((id) => live[id]?.garmin_time && live[id]?.garmin_time !== before[id]?.garmin_time);
      if (result?.geocodePending && newFix) {
        geocodeTimer = setTimeout(() => {
          geocodeTimer = null;
          store.refresh(ids).then((r) => { if (!stopped) setLastRefresh(r); }).catch(() => {});
        }, 15_000);
      }
      const next = nextLivePoll(SPEED_THRESHOLD_KMH, Date.now() / 1000, live, lastKnownGarminTime);
      lastKnownGarminTime = next.lastKnownGarminTime;
      if (AppState.currentState === 'active') timer = setTimeout(poll, next.delayMs);
    };

    poller.current = poll;
    poll();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') poll();
      else stop();
    });
    return () => { stopped = true; poller.current = null; stop(); sub.remove(); };
  }, [store, handshake, trackers]);

  return (
    <FlightsContext.Provider value={{ store, lastRefresh, generation, refresh, clearCache }}>
      {children}
    </FlightsContext.Provider>
  );
}

export function useFlights(): FlightsValue {
  return useContext(FlightsContext);
}

/** The store's flights (getAll()), read again whenever they may have changed; null until the store is read. */
export function useAllFlights(): EffectiveFlight[] | null {
  const { store, generation } = useFlights();
  // generation says when to read the store again.
  return useMemo(() => (store ? store.getAll() : null), [store, generation]);
}
