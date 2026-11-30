/**
 * Settings → Analytics, the web's analytics page (docs/mobile-app-plan.md, phase 11: a page
 * under Settings): the flight-hour accounting by region (core's accounting): the overall
 * totals, then each month, newest first, which a tap opens to its regions, as the web's
 * selected month. It reads the active trackers' completed flights, filtered by the Flights
 * tab's filter, which the web's dashboard and analytics pages share too; the toolbar's filter
 * button opens the same sheet.
 *
 * The rows above them open the web page's map (Heatmaps, analytics-map.tsx) and its stream
 * graph (analytics-stream.tsx).
 */
import { useMemo, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { DisclosureGroup, Form, HStack, Host, Section, Spacer, Text } from '@expo/ui/swift-ui';
import { font, foregroundStyle, monospacedDigit } from '@expo/ui/swift-ui/modifiers';
import {
  ACCOUNTING_NO_COMPLETED, ACCOUNTING_NO_FLIGHTS, accountingHoursLabel, accountingMonthLabel, accountingMonths, accountingOverall, accountingRegionRows,
  type AccountingRegionRow, type AccountingTotals,
} from '@wingbeat/core/accounting';
import { plural } from '@wingbeat/core/format';
import type { Regions } from '@wingbeat/core/regions';
import { useAccounts } from '@/lib/accounts-context';
import { loadAnalyticsRegions, useAnalyticsFlights, type CompletedFlight } from '@/lib/analytics';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { FilterToolbarButton } from '@/lib/filter-button';
import { LoadedRows } from '@/lib/loaded-rows';
import { Placeholder } from '@/lib/placeholder';
import { SettingsLink } from '@/lib/settings-link';
import { useLoaded } from '@/lib/use-loaded';

const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });

const pct = (p: number | null) => (p === null ? '' : ` (${p}%)`);
const stopsLabel = (n: number) => plural(n, 'stop', 'stops');

/** A total's line: its hours and stops. */
const totalsDetail = (t: AccountingTotals) => `${accountingHoursLabel(t.totalHours)} · ${stopsLabel(t.totalStops)}`;

/** A region's row: its hours and share (none for a home base), and its stops and share. */
function RegionRow({ row }: { row: AccountingRegionRow }) {
  const hours = row.hours === null ? 'Home base' : accountingHoursLabel(row.hours) + pct(row.hoursPct);
  return <DetailRow title={row.region} detail={`${hours} · ${stopsLabel(row.stops)}${pct(row.stopsPct)}`} />;
}

/** The Overall and Months sections; a month opens to its regions, one at a time. */
function AccountingSections({ tz, regions, flights, filtered }: { tz: string; regions: Regions; flights: CompletedFlight[]; filtered: boolean }) {
  const [openMonth, setOpenMonth] = useState<string | null>(null);
  const overall = useMemo(() => accountingOverall(regions, flights), [regions, flights]);
  const months = useMemo(() => accountingMonths(tz, regions, flights), [tz, regions, flights]);
  return (
    <>
      <Section title="Overall" footer={filtered ? <Text>Only the flights the filter shows.</Text> : undefined}>
        {overall ? (
          <>
            <DetailRow title="Total" trailing={<RowTag text={totalsDetail(overall)} />} />
            {accountingRegionRows(regions, overall).map((row) => <RegionRow key={row.region} row={row} />)}
          </>
        ) : <Text modifiers={[SECONDARY]}>{ACCOUNTING_NO_COMPLETED}</Text>}
      </Section>
      <Section title="Months">
        {months.length === 0 ? <Text modifiers={[SECONDARY]}>{ACCOUNTING_NO_FLIGHTS}</Text> : months.map((m) => (
          <DisclosureGroup key={m.key} isExpanded={openMonth === m.key}
            onIsExpandedChange={(open) => setOpenMonth(open ? m.key : null)}>
            <DisclosureGroup.Label>
              <HStack>
                <Text>{accountingMonthLabel(m.key)}</Text>
                <Spacer />
                <Text modifiers={[font({ textStyle: 'footnote' }), monospacedDigit(), SECONDARY]}>{totalsDetail(m)}</Text>
              </HStack>
            </DisclosureGroup.Label>
            {accountingRegionRows(regions, m).map((row) => <RegionRow key={row.region} row={row} />)}
          </DisclosureGroup>
        ))}
      </Section>
    </>
  );
}

export default function AnalyticsScreen() {
  const router = useRouter();
  const { active } = useAccounts();
  const { tz, flights, filtered } = useAnalyticsFlights();
  // Wrapped: LoadedRows reads a falsy result (null regions) as still loading.
  const regions = useLoaded(loadAnalyticsRegions);

  if (!tz || !flights) return <Placeholder />;
  return (
    <>
      <Stack.Toolbar placement="right">
        <FilterToolbarButton filtered={filtered} onPress={() => router.push('/settings/filters')} />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form>
          <Section>
            <SettingsLink title="Heatmaps" systemImage="flame" onPress={() => router.push('/settings/analytics-map')} />
            <SettingsLink title="Stream Graph" systemImage="chart.line.uptrend.xyaxis"
              onPress={() => router.push('/settings/analytics-stream')} />
          </Section>
          <LoadedRows loaded={regions} what="the regions">
            {/* Keyed by account: another account's month doesn't open. */}
            {(data) => <AccountingSections key={active?.id} tz={tz} regions={data.regions} flights={flights} filtered={filtered} />}
          </LoadedRows>
        </Form>
      </Host>
    </>
  );
}
