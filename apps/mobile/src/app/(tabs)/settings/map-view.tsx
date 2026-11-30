/**
 * Settings → General → Set from Map, the web's Default map view picker: a map to pan and zoom to
 * the view everyone should land on, starting at General's fields (route params; core's
 * mapViewPickerStart), with a crosshair at its center and the view read out over it (core's
 * mapViewReadout). Use This View hands it back to General's fields (map-view-pick.ts), which
 * still need saving there; going back leaves them as they were.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import type { MapView } from '@wingbeat/core/map-features';
import { availableBasemaps } from '@wingbeat/core/map-style';
import { MAP_VIEW_PICKER_ABOUT, MAP_VIEW_PICKER_ZOOM, mapViewPickerStart, mapViewReadout } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { origin } from '@/lib/api';
import { useBootstrap } from '@/lib/bootstrap-context';
import { EMPTY_COLLECTION } from '@/lib/live';
import { LiveMap } from '@/lib/live-map';
import { MapPill } from '@/lib/map-pill';
import { SFIcon } from '@/lib/map-tools';
import { mapViewPicked } from '@/lib/map-view-pick';
import { Placeholder } from '@/lib/placeholder';
import { stringParam } from '@/lib/route-params';
import { px, shadow, useTokens } from '@/lib/theme';

export default function MapViewScreen() {
  const router = useRouter();
  const t = useTokens();
  const { active } = useAccounts();
  const { bootstrap } = useBootstrap();
  const params = useLocalSearchParams<{ lat?: string; lng?: string; zoom?: string }>();
  const [lat, lng, zoom] = [stringParam(params.lat) ?? '', stringParam(params.lng) ?? '', stringParam(params.zoom) ?? ''];
  const instance = bootstrap?.instance;
  const start = useMemo(() => instance && mapViewPickerStart({ lat, lng, zoom },
    { lat: instance.map_default_lat, lng: instance.map_default_lng, zoom: instance.map_default_zoom }),
  [instance, lat, lng, zoom]);
  // The map reports its view every frame of a gesture: the latest is kept for Use This View, and
  // only the readout re-renders (setReadout), not the screen and its map.
  const view = useRef<MapView>(undefined);
  const setReadout = useRef<(text: string) => void>(null);
  const basemaps = useMemo(() => bootstrap && availableBasemaps(bootstrap), [bootstrap]);
  const overlay = useMemo(() => start && (
    <View style={{ alignSelf: 'stretch', alignItems: 'flex-end', gap: px(t['space-2']) }} pointerEvents="none">
      <View style={{
        alignSelf: 'stretch', paddingVertical: px(t['space-2']), paddingHorizontal: px(t['space-3']),
        borderRadius: px(t['radius-md']), borderWidth: 1, borderColor: t['glass-border'],
        backgroundColor: t['surface-float'], boxShadow: shadow(t['shadow-md']),
      }}>
        <Text style={{ fontSize: 13, color: t['text-secondary'] }}>{MAP_VIEW_PICKER_ABOUT}</Text>
      </View>
      <Readout start={start} setter={setReadout} />
    </View>
  ), [start, t]);
  if (!bootstrap || !active || !start || !basemaps) return <Placeholder />;

  const use = () => {
    mapViewPicked(view.current ?? start);
    router.back();
  };

  return (
    <View style={{ flex: 1, backgroundColor: t['bg-base'] }}>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={use}>Use This View</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <LiveMap
        basemaps={basemaps}
        overlays={bootstrap.overlays}
        origin={origin(active.host)}
        initialView={start}
        positions={EMPTY_COLLECTION}
        tracks={EMPTY_COLLECTION}
        zoomRange={MAP_VIEW_PICKER_ZOOM}
        onViewChange={(v) => {
          view.current = v;
          setReadout.current?.(mapViewReadout(v));
        }}
        overlay={overlay}
      />
      {/* The map's center, which is what's used. */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        <SFIcon name="plus" fallback="+" size={28} color={t['accent']} />
      </View>
    </View>
  );
}

/** The view read out in a pill, set through `setter` as the map moves. */
function Readout({ start, setter }: { start: MapView; setter: RefObject<((text: string) => void) | null> }) {
  const [text, setText] = useState(() => mapViewReadout(start));
  useEffect(() => {
    setter.current = setText;
    return () => { setter.current = null; };
  }, [setter]);
  return <MapPill>{text}</MapPill>;
}
