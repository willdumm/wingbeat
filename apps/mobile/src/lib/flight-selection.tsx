/**
 * The Flights list's Select mode, an admin's bulk edit (the web flight editor's selection
 * bar, src/shared/flight-editor.ts): check flights, then set their aircraft or pilot, Part 91
 * or 135, or remove them from the log or restore them, from the header's menu. What it
 * offers and sends is core's corrections (bulkAssignChoices, bulkFlagActions, BULK_FLAGS,
 * bulkRemoveQuestion). As the web's editor lists completed flights only, a flight in
 * progress can't be selected. The selection stays after an edit, as the web's does.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { setFlightAssignment, setFlightFlags } from '@wingbeat/core/api/corrections';
import {
  BULK_FLAGS, bulkAssignChoices, bulkFlagActions, bulkRemoveQuestion, flightAssignmentRequest, flightFlagsRequest,
  type BulkFlagAction,
} from '@wingbeat/core/corrections';
import { plural } from '@wingbeat/core/format';
import { useAccounts } from './accounts-context';
import type { FlightSelection } from './flight-list';
import type { Flight } from './flights';
import { useFlights } from './flights-context';
import { px, useTokens } from './theme';
import { confirmDestructive, useBusy } from './use-busy';

const FLAG_LABELS: Record<BulkFlagAction, string> = {
  part91: 'Part 91', part135: 'Part 135', remove: 'Remove from Log', restore: 'Restore to Log',
};
const FAILURE = 'Couldn’t change the flights';

/**
 * Select mode over shown (the list's flights, as filtered; completed: the tab's completed
 * flights): whether it's on, the list's FlightSelection while it is, and start/stop. It ends
 * for another account.
 */
export function useFlightSelection(shown: Flight[], completed: Flight[]) {
  const { active } = useAccounts();
  const [selecting, setSelecting] = useState(false);
  const [ids, setIds] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => { setSelecting(false); setIds(new Set()); }, [active?.id]);

  // Completed flights, and removed ones (to restore them).
  const selectable = useMemo(
    () => new Set([...completed.map((f) => f.id), ...shown.filter((f) => f.edit?.excluded).map((f) => f.id)]),
    [completed, shown],
  );
  const choosable = useMemo(() => shown.filter((f) => selectable.has(f.id)), [shown, selectable]);
  // Only what's still listed counts: a flight the filter now hides isn't edited.
  const chosen = useMemo(() => choosable.filter((f) => ids.has(f.id)), [choosable, ids]);

  const start = () => { setIds(new Set()); setSelecting(true); };
  const stop = () => setSelecting(false);
  const toggle = (id: number) => setIds((s) => {
    const next = new Set(s);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const all = chosen.length === choosable.length && choosable.length > 0;
  const selection: FlightSelection | null = selecting ? {
    checked: (row) => (selectable.has(row.id) ? ids.has(row.id) : null),
    toggle: (row) => toggle(row.id),
    bar: <SelectionBar count={chosen.length} all={all}
      onAll={() => setIds(all ? new Set() : new Set(choosable.map((f) => f.id)))} />,
  } : null;
  return { selecting, selection, chosen, start, stop };
}

/** "3 selected" and Select All (every flight the list shows, closed days' too) or Deselect All. */
function SelectionBar({ count, all, onAll }: { count: number; all: boolean; onAll: () => void }) {
  const t = useTokens();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: px(t['space-4']), paddingBottom: px(t['space-2']) }}>
      <Text style={{ flex: 1, fontSize: 13, color: t['text-muted'] }}>{count ? plural(count, 'flight', 'flights') + ' selected' : 'Select flights to edit'}</Text>
      <Pressable onPress={onAll} accessibilityRole="button" hitSlop={8} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: t['accent'] }}>{all ? 'Deselect All' : 'Select All'}</Text>
      </Pressable>
    </View>
  );
}

/** The header's items in Select mode: the edits of chosen (to the instance's aircraft and pilots), and Done (onDone). */
export function SelectionToolbar({ chosen, aircraft, pilots, onDone }: {
  chosen: Flight[];
  aircraft: Parameters<typeof bulkAssignChoices>[0];
  pilots: Parameters<typeof bulkAssignChoices>[1];
  onDone: () => void;
}) {
  const { client } = useAccounts();
  const { refresh } = useFlights();
  const [busy, run] = useBusy();
  if (!client) return null;
  const choices = bulkAssignChoices(aircraft, pilots);

  // Best effort after the write: it went through either way, and the next poll catches up.
  const send = (write: () => Promise<unknown>) => async () => { await write(); await refresh().catch(() => {}); };
  const assign = (body: { aircraft_tail?: string | null; pilot_id?: number | null }) =>
    run(FAILURE, send(() => setFlightAssignment(client, flightAssignmentRequest(chosen, body))));
  const flags = (action: BulkFlagAction) => {
    const write = send(() => setFlightFlags(client, flightFlagsRequest(chosen, BULK_FLAGS[action])));
    if (action === 'remove') confirmDestructive(run, 'Remove from Log', bulkRemoveQuestion(chosen.length), 'Remove', FAILURE, write);
    else run(FAILURE, write);
  };

  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Menu icon="ellipsis.circle" accessibilityLabel="Edit selected flights" title="Edit Flights"
        disabled={busy || !chosen.length}>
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
        {bulkFlagActions(chosen).map((a) => (
          <Stack.Toolbar.MenuAction key={a} destructive={a === 'remove'} onPress={() => flags(a)}>{FLAG_LABELS[a]}</Stack.Toolbar.MenuAction>
        ))}
      </Stack.Toolbar.Menu>
      <Stack.Toolbar.Button variant="done" disabled={busy} onPress={onDone}>Done</Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
}
