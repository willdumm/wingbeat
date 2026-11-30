/**
 * Settings → General → Set from Map, the web's Default map view picker: a map to pan and zoom to
 * the view everyone should land on, starting at General's fields (route params; core's
 * mapViewPickerStart), with a crosshair at its center and the view read out over it (core's
 * mapViewReadout). Use This View hands it back to General's fields (map-view-pick.ts), which
 * still need saving there; going back leaves them as they were.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { availableBasemaps } from '@wingbeat/core/map-style';
import { MAP_VIEW_PICKER_ABOUT, MAP_VIEW_PICKER_ZOOM, mapViewPickerStart, mapViewReadout, type MapView } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { origin } from '@/lib/api';
import { useBootstrap } from '@/lib/bootstrap-context';
import { EMPTY_COLLECTION } from '@/lib/live';
import { LiveMap } from '@/lib/live-map';
import { MapPill } from '@/lib/map-pill';
import { SFIcon } from '@/lib/map-tools';
import { mapViewPicked } from '@/lib/map-view-pick';
import { Placeholder } from '@/lib/placeholder';
import { useTokens } from '@/lib/theme';

export default function MapViewScreen() {
  const router = useRouter();
  const t = useTokens();
  const { active } = useAccounts();
  const { bootstrap } = useBootstrap();
  const { lat = '', lng = '', zoom = '' } = useLocalSearchParams<{ lat?: string; lng?: string; zoom?: string }>();
  const instance = bootstrap?.instance;
  const [start] = useState(() => instance && mapViewPickerStart({ lat, lng, zoom },
    { lat: instance.map_default_lat, lng: instance.map_default_lng, zoom: instance.map_default_zoom }));
  const [view, setView] = useState<MapView | undefined>(start);
  if (!bootstrap || !active || !start || !view) return <Placeholder />;

  const use = () => {
    mapViewPicked(view);
    router.back();
  };

  return (
    <View style={{ flex: 1, backgroundColor: t['bg-base'] }}>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={use}>Use This View</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <LiveMap
        basemaps={availableBasemaps(bootstrap)}
        overlays={bootstrap.overlays}
        origin={origin(active.host)}
        initialView={start}
        positions={EMPTY_COLLECTION}
        tracks={EMPTY_COLLECTION}
        zoomRange={MAP_VIEW_PICKER_ZOOM}
        onViewChange={setView}
        overlay={<MapPill>{`${MAP_VIEW_PICKER_ABOUT}\n${mapViewReadout(view)}`}</MapPill>}
      />
      {/* The map's center, which is what's used. */}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        <SFIcon name="plus" fallback="+" size={28} color={t['accent']} />
      </View>
    </View>
  );
}
