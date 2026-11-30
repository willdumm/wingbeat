/**
 * A settings page's data from the active account's server: loaded when the page opens and
 * again on `reload` (after each change it makes), cleared when the account changes, and a
 * late response from an earlier load or account never overwrites a newer one. `failed` is
 * the last load's error text, for the page to show in place of the rows.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '@wingbeat/core/api/client';
import { useAccounts } from './accounts-context';
import { errorText } from './api';

export interface Loaded<T> {
  /** null until the first load lands (or when there's nothing to load). */
  data: T | null;
  failed: string | null;
  reload: () => Promise<void>;
}

/** `load` is null when the page has nothing to load (the instance doesn't send email, say). */
export function useLoaded<T>(load: ((client: ApiClient) => Promise<T>) | null): Loaded<T> {
  const { client } = useAccounts();
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const n = ++latest.current;
    if (!client || !load) return;
    try {
      const d = await load(client);
      if (n === latest.current) { setData(d); setFailed(null); }
    } catch (err) {
      if (n === latest.current) setFailed(errorText(err));
    }
  }, [client, load]);

  useEffect(() => {
    setData(null);
    setFailed(null);
    reload();
    // A response after the page closes is dropped too.
    return () => { latest.current++; };
  }, [reload]);

  return { data, failed, reload };
}
