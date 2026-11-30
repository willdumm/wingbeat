/**
 * The Flights list's Select mode, an admin's bulk edit (the web flight editor's selection
 * bar, src/shared/flight-editor.ts): select flights, then set their aircraft or pilot, Part 91
 * or 135, or remove them from the log or restore them, from the header's menu. What it
 * offers and sends is core's corrections (bulkAssignChoices, bulkFlagActions, BULK_FLAGS,
 * bulkRemoveQuestion). As the web's editor lists completed flights only, a flight in
 * progress can't be selected. The selection stays after an edit, as the web's does, less
 * the flights the list no longer shows.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Stack } from 'expo-router';
import { setFlightAssignment, setFlightFlags } from '@wingbeat/core/api/corrections';
import {
  BULK_FLAGS, bulkAssignChoices, bulkFlagActions, bulkRemoveQuestion, flightAssignmentRequest, flightFlagsRequest,
  type AssignmentChange, type BulkAircraft, type BulkFlagAction, type BulkPilot,
} from '@wingbeat/core/corrections';
import { useAccounts } from './accounts-context';
import type { FlightSelection } from './flight-list';
import type { Flight } from './flights';
import { useFlights } from './flights-context';
import { confirmDestructive, useBusy } from './use-busy';

/** The flag changes' names, as menu items (the flight form's Remove from Log and Restore to Log too). */
export const FLAG_LABELS: Record<BulkFlagAction, string> = {
  part91: 'Part 91', part135: 'Part 135', remove: 'Remove from Log', restore: 'Restore to Log',
};
const FAILURE = 'Couldn’t change the flights';

/**
 * Select mode over shown (the list's flights, as filtered; completed: the tab's completed
 * flights, asked for only while selecting): whether it's on, the list's FlightSelection while it is, the selected flights,
 * and start/stop. It ends for another account.
 */
export function useFlightSelection(shown: Flight[], completed: () => Flight[]) {
  const { active } = useAccounts();
  const [selecting, setSelecting] = useState(false);
  const [ids, setIds] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    setSelecting(false);
    setIds(new Set());
  }, [active?.id]);

  // Completed flights, and removed ones (to restore them).
  const completedIds = useMemo(() => new Set(selecting ? completed().map((f) => f.id) : []), [selecting, completed]);
  const canSelect = useCallback((f: { id: number; removed?: boolean; edit?: Flight['edit'] }) =>
    completedIds.has(f.id) || !!f.removed || !!f.edit?.excluded, [completedIds]);
  const selectable = useMemo(() => shown.filter(canSelect), [shown, canSelect]);
  const selected = useMemo(() => selectable.filter((f) => ids.has(f.id)), [selectable, ids]);
  // A flight the list stops showing (the filter, a removal) leaves the selection, as the web's.
  useEffect(() => {
    setIds((s) => (selected.length === s.size ? s : new Set(selected.map((f) => f.id))));
  }, [selected]);

  const allSelected = selectable.length > 0 && selected.length === selectable.length;
  const selection: FlightSelection | null = selecting ? {
    stateOf: (row) => (!canSelect(row) ? 'disabled' : ids.has(row.id) ? 'checked' : 'unchecked'),
    toggle: (row) => setIds((s) => {
      const next = new Set(s);
      if (!next.delete(row.id)) next.add(row.id);
      return next;
    }),
    count: selected.length,
    allSelected,
    toggleAll: () => setIds(allSelected ? new Set() : new Set(selectable.map((f) => f.id))),
  } : null;
  return {
    selecting, selection, selected,
    start: () => { setIds(new Set()); setSelecting(true); },
    stop: () => setSelecting(false),
  };
}

/** The header's items in Select mode: the edits of selected (to the instance's aircraft and pilots), and Done (onDone). */
export function SelectionToolbar({ selected, aircraft, pilots, onDone }: {
  selected: Flight[];
  aircraft: BulkAircraft[];
  pilots: BulkPilot[];
  onDone: () => void;
}) {
  const { client } = useAccounts();
  const { refresh } = useFlights();
  const [busy, run] = useBusy();
  if (!client) return null;
  const choices = bulkAssignChoices(aircraft, pilots);

  // Refreshing after the write is best effort: it went through either way, and the next poll catches up.
  const thenRefresh = (write: () => Promise<unknown>) => async () => { await write(); await refresh().catch(() => {}); };
  const assign = (change: AssignmentChange) =>
    run(FAILURE, thenRefresh(() => setFlightAssignment(client, flightAssignmentRequest(selected, change))));
  const setFlags = (action: BulkFlagAction) => {
    const write = thenRefresh(() => setFlightFlags(client, flightFlagsRequest(selected, BULK_FLAGS[action])));
    if (action === 'remove') confirmDestructive(run, FLAG_LABELS.remove, bulkRemoveQuestion(selected.length), 'Remove', FAILURE, write);
    else run(FAILURE, write);
  };

  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Menu icon="ellipsis.circle" accessibilityLabel="Edit selected flights" title="Edit Flights"
        disabled={busy || !selected.length}>
        <Stack.Toolbar.Menu icon="airplane" title="Set Aircraft">
          {choices.aircraft.map((c) => (
            <Stack.Toolbar.MenuAction key={c.value ?? ''} onPress={() => assign({ aircraft_tail: c.value })}>{c.label}</Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Menu icon="person" title="Set Pilot">
          {choices.pilots.map((c) => (
            <Stack.Toolbar.MenuAction key={c.value ?? ''} onPress={() => assign({ pilot_id: c.value })}>{c.label}</Stack.Toolbar.MenuAction>
          ))}
        </Stack.Toolbar.Menu>
        {bulkFlagActions(selected).map((a) => (
          <Stack.Toolbar.MenuAction key={a} destructive={a === 'remove'} onPress={() => setFlags(a)}>{FLAG_LABELS[a]}</Stack.Toolbar.MenuAction>
        ))}
      </Stack.Toolbar.Menu>
      <Stack.Toolbar.Button variant="done" disabled={busy} onPress={onDone}>Done</Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
}
