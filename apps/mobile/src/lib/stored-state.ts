/**
 * State kept in expo-sqlite/kv-store as JSON (the keys and parse functions are in prefs.ts).
 * It's read synchronously, so a screen starts with the stored value rather than flashing the
 * default; a write goes out in the background.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Storage from 'expo-sqlite/kv-store';

export function readStored<T>(key: string, parse: (stored: unknown) => T): T {
  try {
    const s = Storage.getItemSync(key);
    return parse(s == null ? undefined : JSON.parse(s));
  } catch {
    return parse(undefined);
  }
}

// Each key's hooks, so a write shows in every screen that reads the key (Appearance's map
// colors on the Live tab's map).
const listeners = new Map<string, Set<(value: unknown) => void>>();

/**
 * useState backed by the store under key, re-read when key changes (an account switch); a
 * write updates every hook on the same key. With a null key (no account) it's kept in memory only.
 */
export function useStoredState<T>(key: string | null, parse: (stored: unknown) => T): [T, (next: T | ((prev: T) => T)) => void] {
  const read = (k: string | null) => (k ? readStored(k, parse) : parse(undefined));
  const [state, setState] = useState(() => ({ key, value: read(key) }));
  const current = state.key === key ? state : { key, value: read(key) };
  if (current !== state) setState(current);

  const latest = useRef(current);
  latest.current = current;
  const own = useRef<(value: unknown) => void>(null);
  useEffect(() => {
    if (!key) return;
    const listener = (value: unknown) => {
      latest.current = { key, value: value as T };
      setState(latest.current);
    };
    own.current = listener;
    const set = listeners.get(key) ?? new Set();
    listeners.set(key, set.add(listener));
    return () => {
      set.delete(listener);
      if (!set.size) listeners.delete(key);
    };
  }, [key]);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const value = typeof next === 'function' ? (next as (prev: T) => T)(latest.current.value) : next;
    latest.current = { key, value };
    setState(latest.current);
    if (!key) return;
    listeners.get(key)?.forEach((l) => { if (l !== own.current) l(value); });
    Storage.setItemAsync(key, JSON.stringify(value)).catch(() => {});
  }, [key]);

  return [current.value, set];
}
