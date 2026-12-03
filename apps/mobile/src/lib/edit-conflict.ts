/**
 * The edit forms' side of "Edit conflicts" (src/index.ts): the "Last changed by …" line from
 * the record's history, and the Alert when the record changed since the form was filled,
 * whether a save's 409 says so or the history shows it when the form opens. As on the web
 * (src/shared/edit-history.ts), the only way on is Reload, so the user sees the other change
 * before making their own.
 */
import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { ApiHttpError, type EditConflict } from '@wingbeat/core/api/client';
import { getEditHistory } from '@wingbeat/core/api/edit-history';
import { editConflictText, lastEditText, type HistoryRef } from '@wingbeat/core/edit-history';
import { useAccounts } from './accounts-context';

// Whether the Alert is up, so a save's 409 doesn't stack a second one on the form's.
let alertShown = false;

/** Offers to reload a form whose record changed since it was filled (conflict: the newer change). */
export function alertEditConflict(tz: string, conflict: Pick<EditConflict, 'at' | 'user_name'>, reload: () => void): void {
  if (alertShown) return;
  alertShown = true;
  const done = () => { alertShown = false; };
  Alert.alert('Changed Since Loaded', editConflictText(tz, conflict) + ' Reload it to see the change; your edits here are discarded.', [
    { text: 'Cancel', style: 'cancel', onPress: done },
    { text: 'Reload', onPress: () => { done(); reload(); } },
  ], { onDismiss: done });
}

/**
 * Runs a write sent as of a history id, resolved with whether it was saved: when the server
 * refuses it as an edit conflict (409), alertEditConflict offers `reload` and it's false.
 * Other failures are thrown.
 */
export async function withConflict(tz: string, reload: () => void, write: () => Promise<unknown>): Promise<boolean> {
  try {
    await write();
    return true;
  } catch (err) {
    if (!(err instanceof ApiHttpError && err.conflict)) throw err;
    alertEditConflict(tz, err.conflict, reload);
    return false;
  }
}

/**
 * The record's "Last changed by …" line ('' when it has no history or the fetch failed),
 * fetched whenever ref's key or base changes. A change newer than base (the history id the
 * form was filled as of) calls onNewer with it, so the conflict shows before the user edits.
 */
export function useLastEdit(tz: string, ref: HistoryRef | null, base: number, onNewer: (h: EditConflict) => void): string {
  const { client } = useAccounts();
  const [text, setText] = useState('');
  const newer = useRef(onNewer);
  newer.current = onNewer;
  const key = ref && ref.entities.join(',') + ':' + ref.key;
  // Another record's line goes at once; the same record's stays until the refetch replaces it.
  useEffect(() => setText(''), [key]);
  useEffect(() => {
    if (!client || !ref) return;
    let live = true;
    getEditHistory(client, ref.entities, ref.key, 2).then(({ history: [h, prev] }) => {
      if (!live || !h) return;
      setText(lastEditText(tz, h, prev));
      if (h.id > base) newer.current(h);
    }, () => {});
    return () => { live = false; };
    // ref itself is left out: a new object each render, it changes only with key.
  }, [client, key, base, tz]);
  return text;
}
