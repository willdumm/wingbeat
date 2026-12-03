/**
 * The map of the Live tab and the flight detail: the basemap and overlays the user picked
 * (core's map-style), the basemap in this phone's Map Colors (Settings → Appearance), points
 * in their colors (each tracker's position as a plane turned to its course when `plane` is
 * set, a ground trail's pilot as a hollow dot when `pilot` is, a tapped track point as the
 * web's arrow turned to its heading when `arrow` is, or a flight's start and end, numbered
 * when `label` is: end-markers.tsx) and tracks (each flight in progress, a day's flights, or
 * the one flight; dotted when `trail` is set: a ground trail). The map runs under the status
 * bar, the header and the tab bar; along its top go a full-width bar (the status cards) or a
 * floating overlay (the day banner), and the tools (map-tools.tsx) at its bottom left, clear
 * of them and of a sheet over its bottom (a flight's details: map-sheet.tsx). The tools start
 * with Layers, which picks the basemap and toggles the overlays; picking a basemap resets the
 * overlays to that basemap's defaults, as on the web. Then Elevation (elevation-tool.tsx),
 * which takes the map's taps while it's on, then any the screen adds (Live's Fit all). With
 * `followKey`, the map refits whenever it changes, unless the user moved the map in the last
 * few seconds, in which case it refits once they stop. Each account keeps its choice, between
 * launches too (prefs.ts), and the Live tab and the flight detail share it.
 */
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { PixelRatio, Platform, StyleSheet, View } from 'react-native';
import { Camera, GeoJSONSource, Images, Layer, Map, type CameraRef, type InitialViewState, type MapRef, type ViewState, type ViewStateChangeEvent } from '@maplibre/maplibre-react-native';
import type { TileOverlay } from '@wingbeat/core/api/bootstrap';
import { useIsFocused } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView } from 'react-native-screens/experimental';
import { useAccounts } from './accounts-context';
import { ChoicePicker, ToggleSection } from './choice-list';
import { ElevationChrome, ElevationLayers, useElevationTool } from './elevation-tool';
import { EndMarkers, endMarkerGroups, groupsKey, type EndMarker } from './end-markers';
import { followWait, type TrackPick } from './live';
import { MapTools, type MapTool } from './map-tools';
import { basemapColor, chosenBasemap, defaultOverlayIds, mapStyle as buildMapStyle, parseMapColors, type MapBasemap } from '@wingbeat/core/map-style';
import {
  MAP_IMAGE_IDS, arrowLayer, editorDotLayer, editorDraftLineLayer, planeLayer, positionLayer, regionFillLayer, regionOutlineLayer, trackLayer, trailLayer,
} from '@wingbeat/core/map-layers';
import { accountPrefKey, parseMapChoice } from './prefs';
import { useStoredState } from './stored-state';
import { px, useTokens } from './theme';

/**
 * bottom: how much of the map's bottom a sheet covers (map-sheet.tsx's sheetDetentHeight), to
 * keep the view above it.
 */
export interface LiveMapRef {
  flyTo(center: [number, number], options?: { bottom?: number }): void;
  /** [west, south, east, north] */
  fitBounds(bounds: [number, number, number, number], options?: { bottom?: number }): void;
  /** Pans a point hidden under the bars or a sheet to the middle of the view above it, at the same zoom. */
  reveal(lngLat: [number, number], options?: { bottom?: number }): void;
}

/** The plane markers' and the picked point's arrow's images: signed distance fields, tinted per
 * marker (scripts/gen-map-icons.mjs). The field reaches 6 image pixels out from the outline,
 * and a halo-width counts halo-width / icon-size of them: at icon-size 1/3 a halo of 2 or more
 * reaches the field's end and fills the whole image square, so the halos are 1.5. */
const IMAGES = {
  [MAP_IMAGE_IDS.plane]: { source: require('../../assets/plane.png'), sdf: true },
  [MAP_IMAGE_IDS.arrow]: { source: require('../../assets/arrow.png'), sdf: true },
};

/** Room around fitted bounds, inside the overlay and the bars: clear of the tool column on the left. */
const FIT_PADDING = { top: 24, right: 40, bottom: 24, left: 72 };

/** How long after the user last moved the map a follow refit waits. */
const FOLLOW_IDLE_MS = 10_000;

interface LiveMapProps {
  basemaps: MapBasemap[];
  overlays: TileOverlay[];
  origin: string;
  initialView: InitialViewState;
  positions: GeoJSON.FeatureCollection;
  tracks: GeoJSON.FeatureCollection;
  /** Polygons under the tracks (Settings' regions), in each one's `color` and `width` (core's RegionShape). */
  regions?: GeoJSON.FeatureCollection;
  /** Sources of the screen's own (Analytics' heat and flight lines), over the regions and under the tracks. */
  layers?: ReactNode;
  /** A map editor's marks over everything: dots (editorDotLayer's properties) and a dashed line being drawn. */
  editorMarks?: GeoJSON.FeatureCollection;
  /** Tools after Layers. */
  tools?: MapTool[];
  /** Shown at the top right, below the status bar or the header (clear of a back button). */
  overlay?: ReactNode;
  /**
   * Along the top, below the status bar, with no surface of its own: its contents float over
   * the map (the Live tab's lockup and status card). The map's fits keep clear of it.
   */
  topBar?: ReactNode;
  /**
   * The height of a sheet over the map's bottom (map-sheet.tsx), as it moves: the tools ride
   * on top of it.
   */
  sheetHeight?: number;
  /** A tap on the map, where and at what zoom (the point picker). */
  onPress?: (lngLat: [number, number], zoom: number) => void;
  /** A long press on the map, where. */
  onLongPress?: (lngLat: [number, number]) => void;
  /** The map's center and zoom as it moves, every frame of a gesture (General's Set from Map). */
  onViewChange?: (view: { center: [number, number]; zoom: number }) => void;
  /** How far the map zooms out and in; MapLibre's limits by default. */
  zoomRange?: readonly [number, number];
  /** The track points drawn, which the elevation tool's reference snaps to. */
  picks?: TrackPick[];
  /**
   * Bounds to fit once the bars and the panel are measured (a flight's track), and again
   * whenever fitKey changes.
   */
  fit?: [number, number, number, number] | null;
  fitKey?: unknown;
  /**
   * Fits `fit` again whenever this changes (a new point on Live), once the user has left the
   * map alone for a few seconds; null holds off (a sheet is open) without dropping the change.
   */
  followKey?: unknown;
  ref?: Ref<LiveMapRef>;
}

export function LiveMap({ basemaps, overlays, origin, initialView, positions, tracks, regions, layers, editorMarks, tools = [], overlay, topBar, sheetHeight, fit, fitKey, followKey = null, onPress, onLongPress, onViewChange, zoomRange, picks = [], ref }: LiveMapProps) {
  const t = useTokens();
  const camera = useRef<CameraRef>(null);
  const mapRef = useRef<MapRef>(null);
  // The insets iOS gives the screen (the bars drawn over it: status bar, header, tab bar),
  // measured by where a full-screen safe-area view lays out its content (a smaller view's
  // insets are clipped to its bounds), and where the top bar or overlay ends.
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [safe, setSafe] = useState({ y: 0, height: 0 });
  // The top floors at safe-area-context's (without a header, the native view reports none)
  // and, on iOS, at the header's bottom: the navigation bar is drawn over the map and takes
  // every touch inside its frame, which the measured inset can fall short of, and a legend row
  // up there couldn't be tapped. Android lays its header out above the map instead.
  const { top: statusBar } = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const header = Platform.OS === 'ios' ? headerHeight : 0;
  const insets = { top: Math.max(safe.y, statusBar, header), bottom: safe.height ? Math.max(0, height - safe.y - safe.height) : 0 };
  const [topEdge, setTopEdge] = useState(0);
  const [readoutHeight, setReadoutHeight] = useState(0);
  const gutter = px(t['space-3']);
  const top = insets.top + px(t['space-2']);
  const bottom = insets.bottom + gutter;
  // On top of the sheet, when there is one, and gone when it's pulled up past half the map.
  const toolsBottom = sheetHeight ? sheetHeight + gutter : bottom;
  const toolsShown = !sheetHeight || sheetHeight < height * 0.6;
  const { active } = useAccounts();
  const [choice, setChoice] = useStoredState(active ? accountPrefKey(active.host, active.user.id, 'map') : null, parseMapChoice);
  const basemap = chosenBasemap(basemaps, choice.basemap);
  const onIds = choice.overlays ?? defaultOverlayIds(overlays, basemap?.id ?? null);
  // Settings → Appearance's Map Colors. The style is rebuilt only when the basemap's own
  // correction changes, not another basemap's.
  const [colors] = useStoredState(active ? accountPrefKey(active.host, active.user.id, 'map-colors') : null, parseMapColors);
  const color = basemapColor(basemap, colors);

  // A sheet opens at half the screen (map-sheet.tsx), so fits go in the half above it.
  const fitBottom = sheetHeight ? height / 2 : toolsBottom - gutter;
  const fitBounds = (bounds: [number, number, number, number], duration: number, bottomClear = fitBottom) => camera.current?.fitBounds(bounds, {
    padding: { ...FIT_PADDING, top: FIT_PADDING.top + Math.max(top, topEdge), bottom: FIT_PADDING.bottom + bottomClear },
    duration,
  });
  useImperativeHandle(ref, () => ({
    flyTo: (center, { bottom: bottomClear = 0 } = {}) => camera.current?.flyTo({
      center, zoom: 10, duration: 800,
      padding: { top: Math.max(top, topEdge), bottom: bottomClear, left: 0, right: 0 },
    }),
    fitBounds: (bounds, { bottom: bottomClear } = {}) => fitBounds(bounds, 800, bottomClear),
    reveal: async (lngLat, { bottom: bottomClear = 0 } = {}) => {
      const topClear = Math.max(top, topEdge);
      const [x, y] = await mapRef.current?.project(lngLat) ?? [0, 0];
      const margin = FIT_PADDING.bottom;
      if (x >= margin && x <= width - margin && y >= topClear + margin && y <= height - bottomClear - margin) return;
      camera.current?.easeTo({ center: lngLat, duration: 400, padding: { top: topClear, bottom: bottomClear, left: 0, right: 0 } });
    },
  }), [top, topEdge, fitBottom, width, height]);
  const fitted = useRef<{ key: unknown } | null>(null);
  // The top bar too, so the fit stays below it.
  const measured = safe.height > 0 && (!topBar || topEdge > 0);
  // A screen that isn't shown (another tab, or under a pushed screen) may not have its native
  // camera view, and a command sent to it fails, so fits wait until it's shown again.
  const focused = useIsFocused();
  useEffect(() => {
    if (!fit || !measured || !focused || (fitted.current && fitted.current.key === fitKey)) return;
    fitBounds(fit, fitted.current ? 800 : 0);
    fitted.current = { key: fitKey };
  }, [fit, measured, focused, fitKey]);

  // Following: the latest fit and fitBounds for a timer that fires later, and when the user last
  // moved the map (a gesture, not a fit or a fly).
  const latest = useRef({ fit, fitBounds });
  latest.current = { fit, fitBounds };
  const touched = useRef(0);
  const followed = useRef(followKey);
  const owed = useRef(false);
  const followTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onGesture = ({ nativeEvent: v }: { nativeEvent: ViewStateChangeEvent }) => {
    if (v.userInteraction) touched.current = Date.now();
  };

  const layersTool: MapTool = {
    id: 'layers',
    icon: 'square.3.layers.3d',
    label: 'Layers',
    menu: (
      <>
        {basemaps.length > 1 && (
          <ChoicePicker label="Basemap" style="inline" value={basemap?.id ?? null}
            onChange={(id) => setChoice({ basemap: id, overlays: null })}
            choices={basemaps.map((b) => ({ value: b.id, label: b.label }))} />
        )}
        {overlays.length > 0 && (
          <ToggleSection title="Overlays" choices={overlays.map((o) => ({ value: o.id, label: o.label }))}
            isOn={(id) => onIds.includes(id)}
            onToggle={(id) => setChoice({
              basemap: basemap?.id ?? null,
              overlays: onIds.includes(id) ? onIds.filter((o) => o !== id) : [...onIds, id],
            })} />
        )}
      </>
    ),
  };

  // Numbered points, regrouped into pills whenever the view changes which ones overlap.
  const ends = useMemo(() => positions.features.flatMap((f): EndMarker[] =>
    f.geometry.type === 'Point' && f.properties?.label != null
      ? [{ id: String(f.id), lngLat: f.geometry.coordinates as [number, number], label: String(f.properties.label), color: f.properties.color }]
      : []), [positions]);
  const [view, setView] = useState<Pick<ViewState, 'zoom' | 'bearing'> | null>(null);
  const groups = view ? endMarkerGroups(ends, view) : ends.map((_, i) => [i]);
  const lastKey = useRef('');
  const zoom = useRef(initialView && 'zoom' in initialView ? initialView.zoom ?? 0 : 0);
  useEffect(() => { lastKey.current = ''; }, [ends]);
  // The elevation crosshair: the middle of the view between the bars and a sheet.
  const crosshair = { x: width / 2, y: (Math.max(top, topEdge) + height - (sheetHeight ?? insets.bottom)) / 2 };
  const elevation = useElevationTool({
    picks,
    center: async () => {
      const lngLat = await mapRef.current?.unproject([crosshair.x, crosshair.y]);
      return lngLat ? { lngLat: [lngLat[0], lngLat[1]], zoom: zoom.current } : null;
    },
  });
  // A change owes a refit, paid once the map's been left alone (and the elevation tool, whose
  // reference sits under the crosshair, is off, and the screen is shown); a gesture in the
  // meantime puts it off again.
  useEffect(() => {
    if (followKey == null || elevation.on || !measured || !focused) {
      if (followTimer.current) clearTimeout(followTimer.current);
      followTimer.current = null;
      return;
    }
    if (followKey !== followed.current) owed.current = true;
    followed.current = followKey;
    const pay = () => {
      followTimer.current = null;
      const wait = followWait({ touchedAt: touched.current, now: Date.now(), idleMs: FOLLOW_IDLE_MS });
      if (wait > 0) { followTimer.current = setTimeout(pay, wait); return; }
      const { fit: bounds, fitBounds: fitTo } = latest.current;
      if (bounds) fitTo(bounds, 800);
      owed.current = false;
    };
    if (owed.current && !followTimer.current) pay();
  }, [followKey, elevation.on, measured, focused]);
  useEffect(() => () => { if (followTimer.current) clearTimeout(followTimer.current); }, []);

  const onView = ({ nativeEvent: v }: { nativeEvent: ViewState }) => {
    zoom.current = v.zoom;
    elevation.readCenter();
    onViewChange?.({ center: [v.center[0], v.center[1]], zoom: v.zoom });
    const key = groupsKey(endMarkerGroups(ends, v));
    if (key === lastKey.current && view) return;
    lastKey.current = key;
    setView({ zoom: v.zoom, bearing: v.bearing });
  };

  const pixelRatio = PixelRatio.get();
  const mapStyle = useMemo(() => buildMapStyle({
    basemap,
    overlays: overlays.filter((o) => onIds.includes(o.id)),
    origin,
    pixelRatio,
    background: t['surface-2'],
    color,
  }), [basemap, overlays, onIds.join(','), origin, pixelRatio, t, color?.sat, color?.con, color?.bri]);

  return (
    <View style={{ flex: 1 }} onLayout={(e) => setSize(e.nativeEvent.layout)}>
      <SafeAreaView edges={{ top: true, bottom: true }} pointerEvents="none" style={StyleSheet.absoluteFill}>
        <View style={{ flex: 1 }} onLayout={(e) => setSafe({ y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height })} />
      </SafeAreaView>
      {/* MapLibre places its ornaments within the map's own safe area (inside the bars), so
          their offsets don't add our insets again. With a sheet, the attribution goes top left:
          the sheet isn't part of the map's safe area. */}
      <Map ref={mapRef} style={StyleSheet.absoluteFill} mapStyle={mapStyle} logo={false}
        compass compassPosition={{ top: Math.max(top, topEdge) - insets.top + px(t['space-2']) + (elevation.on ? readoutHeight + px(t['space-2']) : 0), right: gutter }}
        attributionPosition={sheetHeight
          ? { top: Math.max(top, topEdge) - insets.top + px(t['space-2']), left: gutter }
          : { bottom: px(t['space-2']), right: gutter }}
        onRegionWillChange={onGesture}
        onRegionIsChanging={(e) => { onGesture(e); onView(e); }}
        onRegionDidChange={(e) => { onGesture(e); onView(e); }}
        onPress={(e) => (elevation.on ? elevation.press(e.nativeEvent.lngLat, zoom.current) : onPress?.(e.nativeEvent.lngLat, zoom.current))}
        onLongPress={onLongPress && ((e) => onLongPress(e.nativeEvent.lngLat))}>
        <Camera ref={camera} initialViewState={initialView} minZoom={zoomRange?.[0]} maxZoom={zoomRange?.[1]} />
        <Images images={IMAGES} />
        <ElevationLayers tool={elevation} />
        {regions && (
          <GeoJSONSource id="regions" data={regions}>
            <Layer {...regionFillLayer()} />
            <Layer {...regionOutlineLayer()} />
          </GeoJSONSource>
        )}
        {layers}
        <GeoJSONSource id="tracks" data={tracks}>
          <Layer {...trackLayer()} />
          <Layer {...trailLayer()} />
        </GeoJSONSource>
        <GeoJSONSource id="positions" data={positions}>
          <Layer {...positionLayer(t['surface-1'])} />
          <Layer {...planeLayer(t['surface-1'])} />
          {/* A tapped track point: the web's direction arrow, turned to its recorded heading. */}
          <Layer {...arrowLayer(t['surface-1'])} />
        </GeoJSONSource>
        {editorMarks && (
          <GeoJSONSource id="editor" data={editorMarks}>
            <Layer {...editorDraftLineLayer()} />
            <Layer {...editorDotLayer()} />
          </GeoJSONSource>
        )}
        <EndMarkers ends={ends} groups={groups} />
      </Map>
      {topBar ? (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, paddingTop: insets.top }} pointerEvents="box-none"
          onLayout={(ev) => setTopEdge(ev.nativeEvent.layout.height)}>
          {topBar}
        </View>
      ) : overlay ? (
        <View style={{ position: 'absolute', top, left: gutter, right: gutter, alignItems: 'flex-end' }} pointerEvents="box-none"
          onLayout={(ev) => setTopEdge(top + ev.nativeEvent.layout.height)}>
          {overlay}
        </View>
      ) : null}
      <ElevationChrome tool={elevation} center={crosshair} top={Math.max(top, topEdge) + px(t['space-2'])} side={gutter} onReadoutHeight={setReadoutHeight} />
      {toolsShown && <MapTools tools={[...(basemaps.length + overlays.length > 1 ? [layersTool] : []), elevation.tool, ...tools]} left={gutter} bottom={toolsBottom} />}
    </View>
  );
}
