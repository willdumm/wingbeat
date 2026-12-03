/**
 * The active account's GET /api/bootstrap, loaded when the account changes and on return to
 * the foreground, and on reload (after a Settings page changes what it lists: the pilots, say),
 * and the version handshake it answers (handshake.ts).
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { getBootstrap, type BootstrapResponse } from '@wingbeat/core/api/bootstrap';
import { useAccounts } from './accounts-context';
import { handshake, type Handshake } from './handshake';

interface BootstrapValue {
  /** The last bootstrap the active account's server answered; null until then. */
  bootstrap: BootstrapResponse | null;
  /** null until the server has answered. */
  handshake: Handshake | null;
  /**
   * Loads it again, after a write that changes what it lists. A failure keeps the last answer
   * (the write it follows still succeeded) and the next foreground tries again.
   */
  reload: () => Promise<void>;
}

const BootstrapContext = createContext<BootstrapValue>({ bootstrap: null, handshake: null, reload: async () => {} });

export function BootstrapProvider({ children }: { children: ReactNode }) {
  const { client } = useAccounts();
  // Kept with the client it was loaded with: on an account switch the first render has the new
  // client and the old answer (the effect below runs after it), which must not reach the new
  // account (AccountUserSync would save the old instance's name and user onto it).
  const [loaded, setLoaded] = useState<{ client: typeof client; bootstrap: BootstrapResponse } | null>(null);
  const bootstrap = loaded && loaded.client === client ? loaded.bootstrap : null;
  const reloadRef = useRef(async () => {});

  useEffect(() => {
    setLoaded(null);
    if (!client) return;
    let current = true;
    // Only the newest load's answer is kept, so a slow foreground load can't overwrite a reload's.
    let latest = 0;
    // A failed load keeps the last answer; the next foreground tries again.
    const load = () => {
      const seq = ++latest;
      return getBootstrap(client)
        .then((b) => { if (current && seq === latest) setLoaded({ client, bootstrap: b }); })
        .catch(() => {});
    };
    reloadRef.current = load;
    load();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') load(); });
    return () => { current = false; sub.remove(); reloadRef.current = async () => {}; };
  }, [client]);

  const reload = useCallback(() => reloadRef.current(), []);
  return (
    <BootstrapContext.Provider value={{ bootstrap, handshake: bootstrap && handshake(bootstrap), reload }}>
      {children}
    </BootstrapContext.Provider>
  );
}

/** Whether the bootstrap's user is an admin, who edits what Settings lists (false before it loads). */
export const isAdmin = (bootstrap: BootstrapResponse | null | undefined): boolean => bootstrap?.me.role === 'admin';

export function useBootstrap(): BootstrapValue {
  return useContext(BootstrapContext);
}
