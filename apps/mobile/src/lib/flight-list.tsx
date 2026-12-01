/**
 * The flight list (the dashboard's): operator days as sticky headings with their flight
 * count and, when a flight has a track, "Map all" (the day's flights on a map), newest first,
 * and each flight's time and duration, route, assignment and remarks. A tap on a heading
 * opens or closes its day; which are open is core's flight-list (the newest two at first,
 * every day while filtered).
 * A corrected time or label has the web's †; a manual flight its "Manual" chip, a removed one
 * its "Removed" chip. Pull to refresh; with no flights, the empty state fills the screen.
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Pressable, RefreshControl, SectionList, Text, View } from 'react-native';
import { plural } from '@wingbeat/core/format';
import { NO_OPEN_DAYS, withDaysShown, withDayOpen, type OpenDays } from '@wingbeat/core/flight-list';
import { flightSections, type FlightDay, type FlightRow } from './flights';
import { SFIcon } from './map-tools';
import { px, useTokens } from './theme';

const CHIP_TONES = {
  accent: { color: 'accent-text', backgroundColor: 'accent-surface' },
  danger: { color: 'danger-fg', backgroundColor: 'danger-surface' },
} as const;

/** A row's small label (the web's flight chips). */
function Chip({ label, tone }: { label: string; tone: keyof typeof CHIP_TONES }) {
  const t = useTokens();
  const c = CHIP_TONES[tone];
  return (
    <Text style={{
      fontSize: 11, fontWeight: '700', color: t[c.color], backgroundColor: t[c.backgroundColor],
      paddingHorizontal: 6, paddingVertical: 1, borderRadius: px(t['radius-pill']), overflow: 'hidden',
    }}>{label}</Text>
  );
}

/** A row's place in the list's Select mode: checked or not, or a flight that can't be selected. */
export type SelectState = 'checked' | 'unchecked' | 'disabled';

/**
 * One flight's row, also the duty log's (duty-list.tsx). With select (the list's Select
 * mode), a check mark circle leads it; a 'disabled' row is dimmed and can't be tapped.
 */
export function FlightRowView({ row, select, onPress }: { row: FlightRow; select?: SelectState; onPress: () => void }) {
  const t = useTokens();
  const dim = { fontSize: 14, color: t['text-muted'] };
  const checked = select === 'checked';
  return (
    <Pressable
      onPress={onPress}
      disabled={select === 'disabled'}
      accessibilityState={select ? { selected: checked, disabled: select === 'disabled' } : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: px(t['space-3']),
        paddingVertical: px(t['space-3']), paddingHorizontal: px(t['space-4']),
        backgroundColor: pressed ? t['surface-hover'] : checked ? t['accent-surface'] : t['surface-1'],
        borderBottomWidth: 1, borderBottomColor: t['border-subtle'],
        opacity: select === 'disabled' ? 0.4 : 1,
      })}
    >
      {select && (
        <SFIcon name={checked ? 'checkmark.circle.fill' : 'circle'} fallback={checked ? '●' : '○'} size={22}
          color={checked ? t['accent'] : t['text-muted']} />
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: t['text-primary'] }}>
          {row.time}{row.timesEdited ? ' †' : ''}
          {!!row.duration && <Text style={{ fontWeight: '400', color: t['text-muted'] }}> {row.duration}</Text>}
        </Text>
        {(row.route || row.manual || row.removed) && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {!!row.route && <Text style={{ fontSize: 15, color: t['text-secondary'] }}>{row.route}{row.routeEdited ? ' †' : ''}</Text>}
            {row.manual && <Chip label="Manual" tone="accent" />}
            {row.removed && <Chip label="Removed" tone="danger" />}
          </View>
        )}
        {!!row.assignment && <Text style={dim}>{row.assignment}</Text>}
        {row.remarks.map((r, i) => <Text key={i} style={{ ...dim, fontStyle: 'italic' }}>{r}</Text>)}
      </View>
    </Pressable>
  );
}

/** The open days for days (newest first) and a toggle for one. */
function useOpenDays(days: FlightDay[]): [OpenDays, (dayKey: string) => void] {
  const [state, setState] = useState(NO_OPEN_DAYS);
  const shown = withDaysShown(state, days.map((d) => d.dayKey));
  // Updated while rendering (React's "storing information from previous renders"): an
  // effect would draw new days closed for a frame first. shown is state itself once
  // nothing is new, so this settles.
  if (shown !== state) setState(shown);
  const toggle = (dayKey: string) => setState((s) => withDayOpen(s, dayKey, !s.open.has(dayKey)));
  return [shown, toggle];
}

/** The list's Select mode (flight-selection.tsx): each row's state, and the bar that replaces the notice. */
export interface FlightSelection {
  stateOf: (row: FlightRow) => SelectState;
  toggle: (row: FlightRow) => void;
  count: number;
  /** Every flight that can be selected is. */
  allSelected: boolean;
  /** Selects every flight that can be (closed days' too), or none when allSelected. */
  toggleAll: () => void;
}

/** "3 flights selected" and Select All or Deselect All, over the days in Select mode. */
function SelectionBar({ selection }: { selection: FlightSelection }) {
  const t = useTokens();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: px(t['space-4']), paddingBottom: px(t['space-2']) }}>
      <Text style={{ flex: 1, fontSize: 13, color: t['text-muted'] }}>
        {selection.count ? plural(selection.count, 'flight', 'flights') + ' selected' : 'Select flights to edit'}
      </Text>
      <Pressable onPress={selection.toggleAll} accessibilityRole="button" hitSlop={8} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: t['accent'] }}>{selection.allSelected ? 'Deselect All' : 'Select All'}</Text>
      </Pressable>
    </View>
  );
}

/**
 * The flight list. Render it with the account as its key, so another account's list
 * starts over (its open days, its scroll).
 */
export function FlightList({ days, filtered, selection, empty, notice, onSelect, onMapDay, onRefresh }: {
  days: FlightDay[];
  /** The filter is set: every day is open. */
  filtered: boolean;
  /** In Select mode a tap checks a row instead of opening it, and days have no "Map all". */
  selection: FlightSelection | null;
  empty: ReactElement;
  /** Above the days: when the trackers were last polled. */
  notice: string | null;
  onSelect: (row: FlightRow) => void;
  onMapDay: (dayKey: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const t = useTokens();
  const [refreshing, setRefreshing] = useState(false);
  const [openDays, toggleDay] = useOpenDays(days);
  const sections = useMemo(() => flightSections(days, openDays, filtered), [days, openDays, filtered]);
  const refresh = () => {
    setRefreshing(true);
    // A failed refresh keeps what's shown; the screen's notice says so where it can tell.
    onRefresh().catch(() => {}).finally(() => setRefreshing(false));
  };
  return (
    <SectionList
      sections={sections}
      keyExtractor={(row) => String(row.id)}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: t['bg-base'] }}
      contentContainerStyle={days.length ? undefined : { flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      stickySectionHeadersEnabled
      // A long history is hundreds of closed days, each heading a sticky header with up to two
      // SwiftUI hosts (SFIcon). The default window (21 screens) mounted them all on the first
      // visit, a freeze of seconds; 5 screens mounts about a quarter, and fills the first
      // screen in one pass.
      windowSize={5}
      initialNumToRender={20}
      ListHeaderComponent={!days.length ? undefined : selection ? <SelectionBar selection={selection} /> : notice ? (
        <Text style={{ fontSize: 13, color: t['text-muted'], textAlign: 'center', paddingBottom: px(t['space-2']) }}>{notice}</Text>
      ) : undefined}
      renderSectionHeader={({ section }) => (
        <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: t['surface-2'],
          paddingVertical: px(t['space-2']), paddingHorizontal: px(t['space-4']),
        }}>
          {/* While filtered every day is open, so the heading doesn't toggle (as the web's). */}
          <Pressable onPress={() => toggleDay(section.dayKey)} disabled={filtered} hitSlop={8}
            accessibilityRole="button" accessibilityLabel={section.title} accessibilityState={{ expanded: section.open, disabled: filtered }}
            style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.5 : 1 })}>
            <SFIcon name={section.open ? 'chevron.down' : 'chevron.right'} fallback={section.open ? '⌄' : '›'} size={12} color={t['text-muted']} />
            <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', color: t['text-primary'] }}>{section.title}</Text>
            <Text style={{ fontSize: 13, color: t['text-muted'] }}>
              {plural(section.count, 'flight', 'flights')}
            </Text>
          </Pressable>
          {section.mappable && !selection && (
            <Pressable onPress={() => onMapDay(section.dayKey)} accessibilityRole="button" accessibilityLabel={'Map all of ' + section.title} hitSlop={8}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.5 : 1 })}>
              <SFIcon name="map" fallback="⌖" size={13} color={t['accent']} />
              <Text style={{ fontSize: 13, fontWeight: '600', color: t['accent'] }}>Map all</Text>
            </Pressable>
          )}
        </View>
      )}
      // The rows read selection, which the sections don't change with.
      extraData={selection}
      renderItem={({ item }) => selection
        ? <FlightRowView row={item} select={selection.stateOf(item)} onPress={() => selection.toggle(item)} />
        : <FlightRowView row={item} onPress={() => onSelect(item)} />}
      ListEmptyComponent={empty}
    />
  );
}
