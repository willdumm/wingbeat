/**
 * Settings → Analytics → Heatmaps, the web analytics page's map, over the Analytics page's
 * flights (the Flights tab's filter, from the toolbar): the endpoint heat (each flight's
 * endpoints, weighted by its hours away from a home base or one per stop), the route heat,
 * the flight lines and the region outlines, each turned on and off from the Heatmaps tool, as
 * the web's legend does, with the endpoint heat on to start. A tap inside a region, while the
 * outlines are shown, shows its name at the top, as the web's tap does.
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import { availableBasemaps } from '@wingbeat/core/map-style';
import { endpointHeatFeatures, flightLineFeatures, regionBoundFeatures, routeHeatFeature } from '@wingbeat/core/map-features';
import { endpointHeatLayer, endpointHeatSource, flightLinesLayer, routeHeatLayer } from '@wingbeat/core/map-layers';
import { findRegion, OTHER_REGION } from '@wingbeat/core/regions';
import { useAccounts } from '@/lib/accounts-context';
import { loadAnalyticsRegions, useAnalyticsFlights } from '@/lib/analytics';
import { origin } from '@/lib/api';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker, ToggleSection } from '@/lib/choice-list';
import { FilterToolbarButton } from '@/lib/filter-button';
import { initialView } from '@/lib/live';
import { LiveMap } from '@/lib/live-map';
import { MapPill } from '@/lib/map-pill';
import type { MapTool } from '@/lib/map-tools';
import { Placeholder } from '@/lib/placeholder';
import { useTokens } from '@/lib/theme';
import { useLoaded } from '@/lib/use-loaded';

type HeatLayer = 'endpoint' | 'route' | 'lines' | 'regions';
type Weighting = 'time' | 'stops';

/** The web legend's layers, in its order. */
const LAYERS: { value: HeatLayer; label: string }[] = [
  { value: 'endpoint', label: 'Endpoint heatmap' },
  { value: 'route', label: 'Route heatmap' },
  { value: 'lines', label: 'Flight lines' },
  { value: 'regions', label: 'Region boundaries' },
];
const WEIGHTINGS: { value: Weighting; label: string }[] = [
  { value: 'time', label: 'Time' },
  { value: 'stops', label: 'Stops' },
];

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const collection = (features: object[]) => ({ type: 'FeatureCollection', features }) as GeoJSON.FeatureCollection;

export default function AnalyticsMapScreen() {
  const t = useTokens();
  const router = useRouter();
  const { active } = useAccounts();
  const { bootstrap } = useBootstrap();
  const { flights, filtered } = useAnalyticsFlights();
  const loaded = useLoaded(loadAnalyticsRegions);
  const regions = loaded.data?.regions ?? null;
  const [shown, setShown] = useState<HeatLayer[]>(['endpoint']);
  const [weighting, setWeighting] = useState<Weighting>('time');
  const [tapped, setTapped] = useState<string | null>(null);
  const on = (layer: HeatLayer) => shown.includes(layer);

  // Each only while it's shown: the route heat interpolates every track. The endpoint heat
  // waits for the regions, which say where the home bases are.
  const endpoint = useMemo(
    () => (on('endpoint') && flights && loaded.data ? collection(endpointHeatFeatures(regions, flights, weighting)) : null),
    [shown, flights, loaded.data, weighting],
  );
  const route = useMemo(() => {
    const feature = on('route') && flights ? routeHeatFeature(flights) : null;
    return feature && collection([feature]);
  }, [shown, flights]);
  const lines = useMemo(() => (on('lines') && flights ? collection(flightLineFeatures(flights, t['accent'])) : null), [shown, flights, t]);
  const bounds = useMemo(() => (on('regions') && regions ? collection(regionBoundFeatures(regions, t['accent'])) : undefined), [shown, regions, t]);

  if (!bootstrap?.instance || !active) return <Placeholder />;

  const tool: MapTool = {
    id: 'heatmaps',
    icon: 'flame',
    label: 'Heatmaps',
    menu: (
      <>
        <ToggleSection title="Layers" choices={LAYERS} isOn={on}
          onToggle={(layer) => {
            setShown(on(layer) ? shown.filter((l) => l !== layer) : [...shown, layer]);
            if (layer === 'regions') setTapped(null);
          }} />
        {on('endpoint') && <ChoicePicker label="Endpoint weighting" style="inline" value={weighting} onChange={setWeighting} choices={WEIGHTINGS} />}
      </>
    ),
  };
  const note = loaded.failed ? 'Couldn’t load the regions: ' + loaded.failed : on('regions') ? tapped : null;

  return (
    <View style={{ flex: 1, backgroundColor: t['bg-base'] }}>
      <Stack.Toolbar placement="right">
        <FilterToolbarButton filtered={filtered} onPress={() => router.push('/settings/filters')} />
      </Stack.Toolbar>
      <LiveMap
        basemaps={availableBasemaps(bootstrap)}
        overlays={bootstrap.overlays}
        origin={origin(active.host)}
        initialView={initialView(bootstrap.instance, [])}
        positions={EMPTY}
        tracks={EMPTY}
        regions={bounds}
        // The web's order, bottom up: the route heat, the lines, the endpoint heat.
        layers={(
          <>
            {route && (
              <GeoJSONSource id="route-heat" data={route}>
                <Layer {...routeHeatLayer()} />
              </GeoJSONSource>
            )}
            {lines && (
              <GeoJSONSource id="flight-lines" data={lines}>
                <Layer {...flightLinesLayer()} />
              </GeoJSONSource>
            )}
            {endpoint && (
              <GeoJSONSource id="endpoint-heat" data={endpoint} {...endpointHeatSource()}>
                <Layer {...endpointHeatLayer()} />
              </GeoJSONSource>
            )}
          </>
        )}
        tools={[tool]}
        overlay={note ? <MapPill>{note}</MapPill> : undefined}
        onPress={([lon, lat]) => {
          const name = findRegion(regions, lat, lon);
          setTapped(name === OTHER_REGION ? null : name);
        }}
      />
    </View>
  );
}
