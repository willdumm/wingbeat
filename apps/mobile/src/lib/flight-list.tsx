/**
 * The flight list (the dashboard's): months as sticky headings with their flights and hours,
 * newest first; in an open month its operator days, each a heading with its flight count and,
 * when a flight has a track, "Map all" (the day's flights on a map); and each flight's row
 * across the full width, as a plain iOS list draws one: the time and zone at the leading edge,
 * the route with the assignment and remarks under it, the duration at the trailing edge. A tap
 * on a month's or a day's heading opens or closes it; which are open is core's flight-list (the
 * newest three days and their months at first, everything while filtered).
 * A corrected time or label has the web's †; a manual flight its "Manual" chip, a removed one
 * its "Removed" chip. Pull to refresh; with no flights, the empty state fills the screen.
 *
 * React Native, not a SwiftUI List: a long history is thousands of rows, which SectionList
 * mounts a screenful at a time, and nothing in a heading or row is a SwiftUI Host (a Host per
 * heading froze the tab for seconds). Chevrons and check marks are react-native-svg paths.
 */
import { useMemo, useState, type ReactElement } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { plural } from '@wingbeat/core/format';
import { NOTHING_OPEN, isDayOpen, isMonthOpen, withDayOpen, withDaysShown, withMonthOpen, type ListOpenState } from '@wingbeat/core/flight-list';
import { flightMonths, flightSections, type FlightDay, type FlightRow } from './flights';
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

/** A disclosure chevron, pointing right when closed and down when open. */
function Chevron({ open, size, color }: { open: boolean; size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 12 12" style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
      <Path d="M4.5 2.5 L8 6 L4.5 9.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

/** Select mode's check mark circle: filled with a check when checked, an outline when not. */
function CheckCircle({ checked, color, check, outline }: { checked: boolean; color: string; check: string; outline: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      {checked ? (
        <>
          <Circle cx={11} cy={11} r={11} fill={color} />
          <Path d="M6.5 11.2 L9.6 14.2 L15.5 8" stroke={check} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      ) : <Circle cx={11} cy={11} r={10.25} stroke={outline} strokeWidth={1.5} fill="none" />}
    </Svg>
  );
}

/** A row's place in the list's Select mode: checked or not, or a flight that can't be selected. */
export type SelectState = 'checked' | 'unchecked' | 'disabled';

/** "14:05 AKDT" as ["14:05", "AKDT"] (the duty log's "08:00–09:12 AKDT" too). */
function splitZone(time: string): [string, string | null] {
  const i = time.lastIndexOf(' ');
  return i < 0 ? [time, null] : [time.slice(0, i), time.slice(i + 1)];
}

/**
 * One flight's row, also the duty log's (duty-list.tsx). With select (the list's Select
 * mode), a check mark circle leads it; a 'disabled' row is dimmed and can't be tapped.
 * last: the row ends its day, so it has no separator under it.
 */
export function FlightRowView({ row, select, last, onPress }: { row: FlightRow; select?: SelectState; last?: boolean; onPress: () => void }) {
  const t = useTokens();
  const checked = select === 'checked';
  const [clock, zone] = splitZone(row.time);
  const secondary = { fontSize: 15, color: t['text-muted'] };
  // VoiceOver reads the row as one button rather than each Text on its own.
  const label = [
    row.time, row.route, row.manual && 'Manual', row.removed && 'Removed', row.assignment, ...row.remarks, row.duration,
  ].filter(Boolean).join(', ');
  return (
    <Pressable
      onPress={onPress}
      disabled={select === 'disabled'}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={select ? { selected: checked, disabled: select === 'disabled' } : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', paddingLeft: px(t['space-4']),
        backgroundColor: pressed ? t['surface-hover'] : checked ? t['accent-surface'] : t['surface-1'],
        opacity: select === 'disabled' ? 0.4 : 1,
      })}
    >
      {select && (
        <View style={{ marginRight: px(t['space-3']) }}>
          <CheckCircle checked={checked} color={t['accent']} check={t['accent-fg']} outline={t['border-strong']} />
        </View>
      )}
      {/* The separator starts where the content does, as a plain iOS list's. */}
      <View style={{
        flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: px(t['space-3']),
        paddingVertical: px(t['space-3']), paddingRight: px(t['space-4']),
        borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: t['border'],
      }}>
        <View style={{ minWidth: 52 }}>
          <Text style={{ fontSize: 17, fontWeight: '600', color: t['text-primary'], fontVariant: ['tabular-nums'] }}>
            {clock}{row.timesEdited ? ' †' : ''}
          </Text>
          {!!zone && <Text style={{ fontSize: 12, color: t['text-muted'] }}>{zone}</Text>}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          {(row.route || row.manual || row.removed) && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2 }}>
              {!!row.route && <Text style={{ fontSize: 17, color: t['text-primary'] }}>{row.route}{row.routeEdited ? ' †' : ''}</Text>}
              {row.manual && <Chip label="Manual" tone="accent" />}
              {row.removed && <Chip label="Removed" tone="danger" />}
            </View>
          )}
          {!!row.assignment && <Text style={secondary}>{row.assignment}</Text>}
          {row.remarks.map((r, i) => <Text key={i} style={{ ...secondary, fontStyle: 'italic' }}>{r}</Text>)}
        </View>
        {!!row.duration && (
          <Text style={{ fontSize: 17, color: t['text-secondary'], fontVariant: ['tabular-nums'] }}>{row.duration}</Text>
        )}
      </View>
    </Pressable>
  );
}

/**
 * What the list shows open (core's flight-list), as of days (newest first), and its changes.
 * A filtered list's days don't count as shown: the newest days open once it's cleared.
 */
function useOpenState(dayKeys: string[], filtered: boolean): [ListOpenState, (change: (s: ListOpenState) => ListOpenState) => void] {
  const [state, setState] = useState(NOTHING_OPEN);
  const shown = filtered ? state : withDaysShown(state, dayKeys);
  // Updated while rendering (React's "storing information from previous renders"): an
  // effect would draw a new day closed for a frame first. shown is state itself once
  // nothing is new, so this settles.
  if (shown !== state) setState(shown);
  return [shown, setState];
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

function MonthHeading({ title, summary, open, filtered, onToggle }: { title: string; summary: string; open: boolean; filtered: boolean; onToggle: () => void }) {
  const t = useTokens();
  return (
    // While filtered everything is open, so a heading doesn't toggle (as the web's).
    <Pressable onPress={onToggle} disabled={filtered}
      accessibilityRole="button" accessibilityLabel={title + ', ' + summary} accessibilityState={{ expanded: open, disabled: filtered }}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: px(t['space-2']),
        paddingTop: px(t['space-5']), paddingBottom: px(t['space-3']), paddingHorizontal: px(t['space-4']),
        backgroundColor: pressed ? t['surface-hover'] : t['surface-1'],
        borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t['border'],
      })}>
      {!filtered && <Chevron open={open} size={14} color={t['accent']} />}
      <Text style={{ flex: 1, fontSize: 22, fontWeight: '700', color: t['text-primary'] }}>{title}</Text>
      <Text style={{ fontSize: 15, color: t['text-muted'], fontVariant: ['tabular-nums'] }}>{summary}</Text>
    </Pressable>
  );
}

/** first: the month's first day, under the month heading's hairline, so it draws none above. */
function DayHeading({ day, open, first, filtered, onToggle, onMap }: { day: FlightDay; open: boolean; first: boolean; filtered: boolean; onToggle: () => void; onMap: (() => void) | null }) {
  const t = useTokens();
  const count = plural(day.flights.length, 'flight', 'flights');
  return (
    // A band of the list's background between hairlines, as a plain iOS list's section header,
    // so each day stands apart from the rows around it.
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: px(t['space-3']), backgroundColor: t['surface-2'],
      paddingVertical: px(t['space-2']), paddingHorizontal: px(t['space-4']),
      borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t['border'],
    }}>
      <Pressable onPress={onToggle} disabled={filtered} hitSlop={8}
        accessibilityRole="button" accessibilityLabel={day.title + ', ' + count} accessibilityState={{ expanded: open, disabled: filtered }}
        style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: px(t['space-2']), opacity: pressed ? 0.5 : 1 })}>
        {!filtered && <Chevron open={open} size={11} color={t['text-secondary']} />}
        <Text style={{ fontSize: 15, fontWeight: '600', color: t['text-primary'] }}>{day.title}</Text>
        <Text style={{ fontSize: 15, color: t['text-muted'] }}>{count}</Text>
      </Pressable>
      {onMap && (
        <Pressable onPress={onMap} accessibilityRole="button" accessibilityLabel={'Map all of ' + day.title} hitSlop={8}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: t['accent'] }}>Map all</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * The flight list. Render it with the account as its key, so another account's list
 * starts over (its open months and days, its scroll).
 */
export function FlightList({ days, filtered, selection, empty, notice, onSelect, onMapDay, onRefresh }: {
  days: FlightDay[];
  /** The filter is set: every month and day is open. */
  filtered: boolean;
  /** In Select mode a tap checks a row instead of opening it, and days have no "Map all". */
  selection: FlightSelection | null;
  empty: ReactElement;
  /** Above the months: when the trackers were last polled. */
  notice: string | null;
  onSelect: (row: FlightRow) => void;
  onMapDay: (dayKey: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const t = useTokens();
  const [refreshing, setRefreshing] = useState(false);
  const months = useMemo(() => flightMonths(days), [days]);
  const [open, change] = useOpenState(useMemo(() => days.map((d) => d.dayKey), [days]), filtered);
  const sections = useMemo(() => flightSections(months, open, filtered), [months, open, filtered]);
  const refresh = () => {
    setRefreshing(true);
    // A failed refresh keeps what's shown; the screen's notice says so where it can tell.
    onRefresh().catch(() => {}).finally(() => setRefreshing(false));
  };
  return (
    <SectionList
      sections={sections}
      keyExtractor={(item) => item.key}
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: t['surface-1'] }}
      contentContainerStyle={days.length ? undefined : { flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      stickySectionHeadersEnabled
      // Months are few, but an open one can be hundreds of rows: mount about five screens of
      // them, and fill the first screen in one pass.
      windowSize={5}
      initialNumToRender={20}
      ListHeaderComponent={!days.length ? undefined : selection ? <SelectionBar selection={selection} /> : notice ? (
        <Text style={{ fontSize: 13, color: t['text-muted'], textAlign: 'center', paddingBottom: px(t['space-2']) }}>{notice}</Text>
      ) : undefined}
      renderSectionHeader={({ section }) => (
        <MonthHeading title={section.title} summary={section.summary} open={section.open} filtered={filtered}
          onToggle={() => change((s) => withMonthOpen(s, section.monthKey, !isMonthOpen(s, section.monthKey, false)))} />
      )}
      // The rows read selection, which the sections don't change with.
      extraData={selection}
      renderItem={({ item, index }) => item.kind === 'day' ? (
        <DayHeading day={item.day} open={item.open} first={index === 0} filtered={filtered}
          onToggle={() => change((s) => withDayOpen(s, item.day.dayKey, !isDayOpen(s, item.day.dayKey, false)))}
          onMap={item.day.mappable && !selection ? () => onMapDay(item.day.dayKey) : null} />
      ) : selection
        ? <FlightRowView row={item.row} last={item.last} select={selection.stateOf(item.row)} onPress={() => selection.toggle(item.row)} />
        : <FlightRowView row={item.row} last={item.last} onPress={() => onSelect(item.row)} />}
      ListEmptyComponent={empty}
    />
  );
}
