/**
 * Settings → Analytics → Stream Graph, the web analytics page's stream graph, over the
 * Analytics page's flights (the Flights tab's filter, from the toolbar): each region's hours
 * (or stops) per day, week or month up to now, stacked, largest at the bottom (core's
 * streamgraph). The web toolbar's Mode, Scale, Interval and home base buttons are pickers
 * above the chart; the home base toggle is labeled with the base and hidden without one. The
 * options aren't stored, as the web's aren't.
 */
import { useMemo, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Form, Host, RNHostView, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { foregroundStyle } from '@expo/ui/swift-ui/modifiers';
import type { EndpointWeighting, StreamInterval } from '@wingbeat/core/analytics';
import type { Regions } from '@wingbeat/core/regions';
import { streamGraph, streamHomeBaseLabel, type StreamOptions } from '@wingbeat/core/streamgraph';
import { loadAnalyticsRegions, useAnalyticsFlights, type CompletedFlight } from '@/lib/analytics';
import { ChoicePicker } from '@/lib/choice-list';
import { FilterToolbarButton } from '@/lib/filter-button';
import type { FilterChoice as Choice } from '@/lib/flights';
import { LoadedRows } from '@/lib/loaded-rows';
import { Placeholder } from '@/lib/placeholder';
import { StreamChart } from '@/lib/stream-chart';
import { useLoaded } from '@/lib/use-loaded';
import { useNow } from '@/lib/use-now';

const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });

const MODES: Choice<EndpointWeighting>[] = [{ value: 'time', label: 'Time' }, { value: 'stops', label: 'Stops' }];
const SCALES: Choice<boolean>[] = [{ value: false, label: 'Absolute' }, { value: true, label: '%' }];
const INTERVALS: Choice<StreamInterval | 'auto'>[] = [
  { value: 'auto', label: 'Auto' }, { value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' },
];

/** The web's starting options. */
const START: StreamOptions = { mode: 'time', normalized: false, interval: 'auto', showHomeBase: true };

function StreamSections({ tz, regions, flights }: { tz: string; regions: Regions; flights: CompletedFlight[] }) {
  const [opts, setOpts] = useState(START);
  const set = (change: Partial<StreamOptions>) => setOpts((o) => ({ ...o, ...change }));
  const now = Math.floor(useNow(60_000));
  const model = useMemo(() => streamGraph(tz, regions, flights, now, opts), [tz, regions, flights, now, opts]);
  const homeBase = streamHomeBaseLabel(regions);
  return (
    <>
      <Section>
        <ChoicePicker label="Mode" choices={MODES} value={opts.mode} onChange={(mode) => set({ mode })} />
        <ChoicePicker label="Scale" choices={SCALES} value={opts.normalized} onChange={(normalized) => set({ normalized })} />
        <ChoicePicker label="Interval" choices={INTERVALS} value={opts.interval} onChange={(interval) => set({ interval })} />
        {homeBase && <Toggle label={homeBase} isOn={opts.showHomeBase} onIsOnChange={(showHomeBase) => set({ showHomeBase })} />}
      </Section>
      <Section>
        {'empty' in model
          ? <Text modifiers={[SECONDARY]}>{model.empty}</Text>
          : <RNHostView matchContents={{ vertical: true }}><StreamChart model={model} opts={opts} /></RNHostView>}
      </Section>
    </>
  );
}

export default function AnalyticsStreamScreen() {
  const router = useRouter();
  const { tz, flights, filtered } = useAnalyticsFlights();
  const regions = useLoaded(loadAnalyticsRegions);

  if (!tz || !flights) return <Placeholder />;
  return (
    <>
      <Stack.Toolbar placement="right">
        <FilterToolbarButton filtered={filtered} onPress={() => router.push('/settings/filters')} />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form>
          <LoadedRows loaded={regions} what="the regions">
            {(data) => <StreamSections tz={tz} regions={data.regions} flights={flights} />}
          </LoadedRows>
        </Form>
      </Host>
    </>
  );
}
