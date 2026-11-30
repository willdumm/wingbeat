/**
 * State kept in expo-sqlite/kv-store as JSON (the keys and parse functions are in prefs.ts).
 * It's read synchronously, so a screen starts with the stored value rather than flashing the
 * default; a write goes out in the background. What's read or written is kept in memory by key,
 * so every reader sees a write at once, a screen mounted later too (Appearance's map colors on
 * the Live tab's map), without waiting for the store.
 */
import { useCallback, useState, useSyncExternalStore } from 'react';
import Storage from 'expo-sqlite/kv-store';

// Each key's value (parsed) as last read or written, and the hooks to tell when it's written.
// A key is always read with the one parse function prefs.ts gives it, so the cache holds one shape.
const cache = new Map<string, unknown>();
const listeners = new Map<string, Set<() => void>>();

export function readStored<T>(key: string, parse: (stored: unknown) => T): T {
  if (!cache.has(key)) {
    let value: T;
    try {
      const s = Storage.getItemSync(key);
      value = parse(s == null ? undefined : JSON.parse(s));
    } catch {
      value = parse(undefined);
    }
    cache.set(key, value);
  }
  return cache.get(key) as T;
}

function writeStored(key: string, value: unknown) {
  cache.set(key, value);
  listeners.get(key)?.forEach((l) => l());
  Storage.setItemAsync(key, JSON.stringify(value)).catch(() => {});
}

/**
 * Removes keys from the store, then from memory (a read meanwhile would cache the stored value
 * again), and tells their hooks.
 */
export async function removeStored(keys: string[]): Promise<void> {
  await Storage.multiRemove(keys);
  for (const k of keys) {
    cache.delete(k);
    listeners.get(k)?.forEach((l) => l());
  }
}

function subscribe(key: string, listener: () => void) {
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set.add(listener));
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(key);
  };
}

const noSubscription = () => () => {};

/**
 * useState backed by the store under key, re-read when key changes (an account switch); a
 * write reaches every hook on the same key. With a null key (no account) it's kept in memory only.
 */
export function useStoredState<T>(key: string | null, parse: (stored: unknown) => T): [T, (next: T | ((prev: T) => T)) => void] {
  const [memory, setMemory] = useState(() => parse(undefined));
  const value = useSyncExternalStore(
    useCallback((listener: () => void) => (key ? subscribe(key, listener) : noSubscription()), [key]),
    () => (key ? readStored(key, parse) : memory),
  );
  const set = useCallback((next: T | ((prev: T) => T)) => {
    if (!key) { setMemory(next); return; }
    writeStored(key, typeof next === 'function' ? (next as (prev: T) => T)(readStored(key, parse)) : next);
  }, [key, parse]);
  return [value, set];
}
