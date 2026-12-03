/**
 * A screen's one action at a time: `run` marks the screen busy (its Form disables itself)
 * while the action runs, and shows an Alert titled `failure` with the error if it fails;
 * confirmDestructive asks first, with askConfirm. `close` dismisses the screen after an
 * action has gone through (back, or `go`'s navigation), and keeps it busy while it goes: a
 * second Save in the dismissal would write again. With nowhere to go back to (a modal opened
 * on its own), `close()` leaves the screen up: after a delete, it shows its placeholder.
 */
import { useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { errorText } from './api';

export type RunAction = (failure: string, fn: () => Promise<void>) => Promise<void>;

export function useBusy(): [boolean, RunAction, (go?: () => void) => void] {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  // Runs in flight: busy until the last one ends (one run may start another).
  const running = useRef(0);
  const run = useCallback<RunAction>(async (failure, fn) => {
    running.current++;
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      Alert.alert(failure, errorText(err));
    } finally {
      if (--running.current === 0) setBusy(false);
    }
  }, []);
  const close = useCallback((go?: () => void) => {
    // A modal opened on its own (a link) has nowhere to go back to: it stays, usable.
    if (!go && !router.canGoBack()) return;
    setClosing(true);
    if (go) go();
    else router.back();
  }, [router]);
  return [busy || closing, run, close];
}

/** A Cancel/`ok` Alert, resolved with whether the user chose `ok` (dismissing it is Cancel). */
export const askConfirm = (title: string, message: string, ok: string, destructive = false) => new Promise<boolean>((resolve) => {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
    { text: ok, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) });
});

/** A confirmation whose destructive button runs `action` (with `run`'s busy state and failure Alert). */
export async function confirmDestructive(run: RunAction, title: string, message: string, label: string, failure: string,
                                         action: () => Promise<void>): Promise<void> {
  if (await askConfirm(title, message, label, true)) await run(failure, action);
}
