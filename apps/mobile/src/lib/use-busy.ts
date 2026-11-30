/**
 * A screen's one action at a time: `run` marks the screen busy (its Form disables itself)
 * while the action runs, and shows an Alert titled `failure` with the error if it fails.
 */
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { errorText } from './api';

export type RunAction = (failure: string, fn: () => Promise<void>) => Promise<void>;

export function useBusy(): [boolean, RunAction] {
  const [busy, setBusy] = useState(false);
  const run = useCallback<RunAction>(async (failure, fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      Alert.alert(failure, errorText(err));
    } finally {
      setBusy(false);
    }
  }, []);
  return [busy, run];
}
