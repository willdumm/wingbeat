/**
 * The flight list (the dashboard's): operator days as sticky headings with their flight
 * count and, when a flight has a track, "Map all" (the day's flights on a map), newest first,
 * and each flight's time and duration, route, assignment and remarks. A tap on a heading
 * opens or closes its day; which are open is core's flight-list (the newest two at first,
 * every day while filtered).
 * A corrected time or label has the web's †; a manual flight its "Manual" chip, a removed one
 * its "Removed" chip. Pull to refresh; with no flights, the empty state fills the screen.
 */
import { useState, type ReactElement } from 'react';
import { Pressable, RefreshControl, SectionList, Text, View } from 'react-native';
import { isDayOpen, NO_OPEN_DAYS, openDaysShown, openDaysWith, type OpenDays } from '@wingbeat/core/flight-list';
import type { FlightDay, FlightRow } from './flights';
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

/** One flight's row, also the duty log's (duty-list.tsx). */
export function FlightRowView({ row, onPress }: { row: FlightRow; onPress: () => void }) {
  const t = useTokens();
  const dim = { fontSize: 14, color: t['text-muted'] };
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        gap: 2, paddingVertical: px(t['space-3']), paddingHorizontal: px(t['space-4']),
        backgroundColor: pressed ? t['surface-hover'] : t['surface-1'],
        borderBottomWidth: 1, borderBottomColor: t['border-subtle'],
      })}
    >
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
    </Pressable>
  );
}

/**
 * The open days for days (newest first) and a toggle for one, starting over when owner
 * changes (another account's list).
 */
function useOpenDays(days: FlightDay[], owner: string): [OpenDays, (dayKey: string) => void] {
  const [state, setState] = useState({ owner, openDays: NO_OPEN_DAYS });
  const shown = openDaysShown(state.owner === owner ? state.openDays : NO_OPEN_DAYS, days.map((d) => d.dayKey));
  // Updated while rendering (React's "storing information from previous renders"), so new
  // days are open on their first frame; shown is the same object once nothing is new.
  if (state.owner !== owner || shown !== state.openDays) setState({ owner, openDays: shown });
  const toggle = (dayKey: string) => setState((s) => ({ ...s, openDays: openDaysWith(s.openDays, dayKey, !s.openDays.open.has(dayKey)) }));
  return [shown, toggle];
}

export function FlightList({ days, filtered, owner, empty, notice, onSelect, onMapDay, onRefresh }: {
  days: FlightDay[];
  /** The filter is set: every day is open. */
  filtered: boolean;
  /** Whose flights (the account): the open days start over for another. */
  owner: string;
  empty: ReactElement;
  /** Above the days: when the trackers were last polled. */
  notice: string | null;
  onSelect: (row: FlightRow) => void;
  onMapDay: (dayKey: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const t = useTokens();
  const [refreshing, setRefreshing] = useState(false);
  const [openDays, toggleDay] = useOpenDays(days, owner);
  // A closed day's section has no rows; count keeps its flight count for the heading.
  const sections = days.map((d) => {
    const open = isDayOpen(openDays, d.dayKey, filtered);
    return { ...d, open, count: d.data.length, data: open ? d.data : [] };
  });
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
      ListHeaderComponent={notice && days.length ? (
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
              {section.count + (section.count === 1 ? ' flight' : ' flights')}
            </Text>
          </Pressable>
          {section.mappable && (
            <Pressable onPress={() => onMapDay(section.dayKey)} accessibilityRole="button" accessibilityLabel={'Map all of ' + section.title} hitSlop={8}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: pressed ? 0.5 : 1 })}>
              <SFIcon name="map" fallback="⌖" size={13} color={t['accent']} />
              <Text style={{ fontSize: 13, fontWeight: '600', color: t['accent'] }}>Map all</Text>
            </Pressable>
          )}
        </View>
      )}
      renderItem={({ item }) => <FlightRowView row={item} onPress={() => onSelect(item)} />}
      ListEmptyComponent={empty}
    />
  );
}
