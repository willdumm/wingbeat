/**
 * Settings → Analytics, the web's analytics page (docs/mobile-app-plan.md, phase 11: a page
 * under Settings): the flight-hour accounting by region (core's accounting): the overall
 * totals, then each month, newest first, which a tap opens to its regions, as the web's
 * selected month. It reads the active trackers' completed flights, filtered by the Flights
 * tab's filter, which the web's dashboard and analytics pages share too; the toolbar's filter
 * button opens the same sheet.
 */
import { useMemo, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { DisclosureGroup, Form, HStack, Host, Section, Spacer, Text } from '@expo/ui/swift-ui';
import { font, foregroundStyle, monospacedDigit } from '@expo/ui/swift-ui/modifiers';
import {
  ACCOUNTING_NO_COMPLETED, ACCOUNTING_NO_FLIGHTS, accountingHoursLabel, accountingMonthLabel, accountingMonths, accountingOverall, accountingRegionRows,
  type AccountingFlight, type AccountingRegionRow, type AccountingTotals,
} from '@wingbeat/core/accounting';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getRegions } from '@wingbeat/core/api/regions';
import { matchesFlight } from '@wingbeat/core/filters';
import { plural } from '@wingbeat/core/format';
import type { Regions } from '@wingbeat/core/regions';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { useAppliedFilter } from '@/lib/flight-filter-context';
import { isFiltered } from '@/lib/flights';
import { LoadedRows } from '@/lib/loaded-rows';
import { Placeholder } from '@/lib/placeholder';
import { useFlightsTab } from '@/lib/use-flights-tab';
import { useLoaded } from '@/lib/use-loaded';
import { useNow } from '@/lib/use-now';

const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });

// The schema leaves the coordinates unchecked; the web's page reads them as polygons too.
const loadRegions = async (client: ApiClient) => ({ regions: (await getRegions(client)) as Regions });

const pct = (p: number | null) => (p === null ? '' : ` (${p}%)`);
const stopsLabel = (n: number) => plural(n, 'stop', 'stops');

/** A total's line: its hours and stops. */
const totalsDetail = (t: AccountingTotals) => `${accountingHoursLabel(t.totalHours)} · ${stopsLabel(t.totalStops)}`;

/** A region's row: its hours and share (none for a home base), and its stops and share. */
function RegionRow({ row }: { row: AccountingRegionRow }) {
  const hours = row.hours === null ? 'Home base' : accountingHoursLabel(row.hours) + pct(row.hoursPct);
  return <DetailRow title={row.region} detail={`${hours} · ${stopsLabel(row.stops)}${pct(row.stopsPct)}`} />;
}

export default function AnalyticsScreen() {
  const router = useRouter();
  const tab = useFlightsTab();
  const now = useNow(60_000);
  const tz = tab.ready ? tab.tz : null;
  const applied = useAppliedFilter(tz, now);
  const regions = useLoaded(loadRegions);
  const [openMonth, setOpenMonth] = useState<string | null>(null);

  // The web's flightStore.getCompleted(activeTrackerIds), filtered.
  const flights = useMemo(
    () => (tz && tab.ready
      ? tab.flights.filter((f): f is typeof f & AccountingFlight => f.end_time != null && matchesFlight(tz, f, applied))
      : null),
    [tz, tab.ready && tab.flights, applied],
  );
  const tables = useMemo(() => {
    if (!tz || !flights || !regions.data) return null;
    const r = regions.data.regions;
    return { regions: r, overall: accountingOverall(r, flights), months: accountingMonths(tz, r, flights) };
  }, [tz, flights, regions.data]);

  if (!tab.ready) return <Placeholder />;
  const filtered = isFiltered(applied);
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon={filtered ? 'line.3.horizontal.decrease.circle.fill' : 'line.3.horizontal.decrease.circle'}
          accessibilityLabel={filtered ? 'Filter (on)' : 'Filter'} onPress={() => router.push('/settings/filters')} />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form>
          <Section title="Overall" footer={filtered ? <Text>Only the flights the filter shows.</Text> : undefined}>
            <LoadedRows loaded={regions} what="the regions">
              {() => {
                const overall = tables?.overall;
                if (!tables || !overall) return <Text modifiers={[SECONDARY]}>{ACCOUNTING_NO_COMPLETED}</Text>;
                return (
                  <>
                    <DetailRow title="Total" trailing={<RowTag text={totalsDetail(overall)} />} />
                    {accountingRegionRows(tables.regions, overall).map((row) => <RegionRow key={row.region} row={row} />)}
                  </>
                );
              }}
            </LoadedRows>
          </Section>
          {tables && (
            <Section title="Months">
              {tables.months.length === 0 ? <Text modifiers={[SECONDARY]}>{ACCOUNTING_NO_FLIGHTS}</Text> : tables.months.map((m) => (
                <DisclosureGroup key={m.key} isExpanded={openMonth === m.key}
                  onIsExpandedChange={(open) => setOpenMonth(open ? m.key : null)}>
                  <DisclosureGroup.Label>
                    <HStack>
                      <Text>{accountingMonthLabel(m.key)}</Text>
                      <Spacer />
                      <Text modifiers={[font({ textStyle: 'footnote' }), monospacedDigit(), SECONDARY]}>{totalsDetail(m)}</Text>
                    </HStack>
                  </DisclosureGroup.Label>
                  {accountingRegionRows(tables.regions, m).map((row) => <RegionRow key={row.region} row={row} />)}
                </DisclosureGroup>
              ))}
            </Section>
          )}
        </Form>
      </Host>
    </>
  );
}
