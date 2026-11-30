import { useMemo } from 'react';
import { Stack, useRouter } from 'expo-router';
import { emptyFilterState, isFilterSet, matchesFlight } from '@wingbeat/core/filters';
import { plural } from '@wingbeat/core/format';
import { relativeTime } from '@wingbeat/core/time';
import { useAccounts } from '@/lib/accounts-context';
import { useAppliedFilter, useFlightFilter } from '@/lib/flight-filter-context';
import { EmptyState } from '@/lib/empty-state';
import { FilterToolbarButton } from '@/lib/filter-button';
import { FlightList } from '@/lib/flight-list';
import { SelectionToolbar, useFlightSelection } from '@/lib/flight-selection';
import { useFlights } from '@/lib/flights-context';
import { flightDays, type Flight } from '@/lib/flights';
import { Placeholder } from '@/lib/placeholder';
import { useAlerts } from '@/lib/use-alerts';
import { useFlightsTab } from '@/lib/use-flights-tab';
import { useNow } from '@/lib/use-now';

const NO_FLIGHTS = (): Flight[] => [];

export default function FlightsScreen() {
  const router = useRouter();
  const { active } = useAccounts();
  const tab = useFlightsTab();
  const { refresh, lastRefresh } = useFlights();
  const { setFilter, setPreset, showRemoved } = useFlightFilter();
  const now = useNow(60_000);
  const alerts = useAlerts();
  const tz = tab.ready ? tab.tz : null;
  const applied = useAppliedFilter(tz, now);
  const flights = tab.ready ? (showRemoved && tab.isAdmin ? tab.flightsWithRemoved : tab.flights) : null;
  const roster = tab.ready ? tab.roster : null;
  const shown = useMemo(() => (tz && flights ? flights.filter((f) => matchesFlight(tz, f, applied)) : []), [flights, tz, applied]);
  const days = useMemo(
    () => (tz && roster ? flightDays(tz, shown, roster) : []),
    [shown, roster?.hasAircraft, roster?.hasPilots, tz],
  );
  const select = useFlightSelection(shown, tab.ready ? tab.completedFlights : NO_FLIGHTS);

  if (!tab.ready) return <Placeholder />;
  const filtered = isFilterSet(applied);
  return (
    <>
      {select.selecting ? (
        <SelectionToolbar selected={select.selected} aircraft={tab.bootstrap.aircraft} pilots={tab.bootstrap.pilots} onDone={select.stop} />
      ) : (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button icon={alerts?.length ? 'bell.badge' : 'bell'}
            accessibilityLabel={alerts?.length ? plural(alerts.length, 'alert', 'alerts') : 'Alerts'}
            onPress={() => router.push('/flights/alerts')} />
          <FilterToolbarButton filtered={filtered} onPress={() => router.push('/flights/filters')} />
          {/* The web's Edit flights: an admin's bulk edit. */}
          {tab.isAdmin && <Stack.Toolbar.Button disabled={!days.length} onPress={select.start}>Select</Stack.Toolbar.Button>}
        </Stack.Toolbar>
      )}
      <FlightList
        // Another account's list starts over.
        key={active?.id}
        days={days}
        filtered={filtered}
        selection={select.selection}
        // The dashboard's "updated" time: when the server last polled the trackers.
        notice={lastRefresh?.lastPolled ? 'Updated ' + relativeTime(now, lastRefresh.lastPolled) : null}
        // A removed flight opens its form, to restore it.
        onSelect={(row) => router.push({ pathname: row.removed ? '/flights/flight' : '/flights/[id]', params: { id: String(row.id) } })}
        onMapDay={(day) => router.push({ pathname: '/flights/day', params: { day } })}
        onRefresh={refresh}
        empty={filtered ? (
          <EmptyState title="No matching flights" systemImage="line.3.horizontal.decrease.circle" description="No flights match the filter."
            action={{ label: 'Clear Filter', onPress: () => { setFilter(emptyFilterState()); setPreset('all'); } }} />
        ) : <EmptyState title="No flights yet" systemImage="airplane" description="Flights appear here once a tracker records one." />}
      />
    </>
  );
}
