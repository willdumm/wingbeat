/**
 * Settings → Map Content → Named Points (admin only), the web's named-points map editor: the
 * points (GET /api/named-points; core's namedPointsList) as dots on the full-screen map, the
 * selected one's radius drawn around it (with Show Every Radius, each one's), and a sheet over
 * the map, as Maps shows a place. The sheet lists the points by name with their radius
 * (namedPointDetail); a tap on a row, or on a dot, selects that point, and the sheet then
 * edits its name and radius or deletes it. From the list, a tap anywhere else on the map
 * places a new point there, which the sheet names and adds (another tap moves it, keeping
 * what's typed); while a saved point is selected, it goes back to the list. Writes send core's
 * namedPointRequest and namedPointCreateRequest, as the web's, and the list is loaded again
 * after each one.
 */
import { useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Stack, useIsFocused } from 'expo-router';
import { Button, LabeledContent, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { buttonStyle, disabled, keyboardType, labelStyle } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { createNamedPoint, deleteNamedPoint, getNamedPoints, updateNamedPoint } from '@wingbeat/core/api/named-points';
import { mercatorPixel } from '@wingbeat/core/live';
import { availableBasemaps } from '@wingbeat/core/map-style';
import { MAP_EDITOR_ADDING, MAP_EDITOR_SELECTED } from '@wingbeat/core/map-layers';
import { circleRing } from '@wingbeat/core/regions';
import {
  NAMED_POINTS_ABOUT, namedPointCreateRequest, namedPointDeleteQuestion, namedPointDetail, namedPointFields, namedPointRequest,
  namedPointsCount, namedPointsList, type NamedPoint, type NamedPointFields,
} from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { origin } from '@/lib/api';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow } from '@/lib/detail-row';
import { initialView } from '@/lib/live';
import { LiveMap, type LiveMapRef } from '@/lib/live-map';
import { LoadedRows } from '@/lib/loaded-rows';
import { MapSheet, sheetDetentHeight } from '@/lib/map-sheet';
import { Placeholder } from '@/lib/placeholder';
import { useTokens } from '@/lib/theme';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

/** How near a tap must be to a dot (screen points) to select it, for a fingertip. */
const TAP_REACH = 22;

const NO_POINTS: NamedPoint[] = [];
const BLANK = namedPointFields();

/** A saved point picked, or a spot picked for a new one ([lon, lat]). */
type Selection = { kind: 'point'; id: number } | { kind: 'new'; lngLat: [number, number] } | null;

const loadPoints = async (client: ApiClient) => namedPointsList(await getNamedPoints(client));

export default function NamedPointsScreen() {
  const t = useTokens();
  const focused = useIsFocused();
  const { active, client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const admin = bootstrap?.me.role === 'admin';
  const points = useLoaded(admin ? loadPoints : null);
  const [busy, run] = useBusy();
  const map = useRef<LiveMapRef>(null);
  const { height: screen } = useWindowDimensions();
  const [sheetHeight, setSheetHeight] = useState<number>();
  const [selection, setSelection] = useState<Selection>(null);
  const [fields, setFields] = useState<NamedPointFields>(BLANK);
  const [allRadii, setAllRadii] = useState(false);

  const list = points.data ?? NO_POINTS;
  const selected = selection?.kind === 'point' ? list.find((p) => p.id === selection.id) ?? null : null;
  const spot = selection?.kind === 'new' ? selection.lngLat : null;
  // Where the sheet keeps the map: the selected point, or the new one's spot.
  const at: [number, number] | null = selected ? [selected.lon, selected.lat] : spot;

  const features = useMemo(() => {
    const dot = (lngLat: [number, number], color: string, id: string): GeoJSON.Feature =>
      ({ type: 'Feature', id, properties: { color }, geometry: { type: 'Point', coordinates: lngLat } });
    const color = (p: NamedPoint) => (p.id === selected?.id ? MAP_EDITOR_SELECTED : t['accent']);
    return {
      positions: {
        type: 'FeatureCollection' as const,
        features: [
          ...list.map((p) => dot([p.lon, p.lat], color(p), String(p.id))),
          ...(spot ? [dot(spot, MAP_EDITOR_ADDING, 'new')] : []),
        ],
      },
      // Each radius drawn dotted, as a ground trail is.
      radii: {
        type: 'FeatureCollection' as const,
        features: list.flatMap((p): GeoJSON.Feature[] => p.maxKm && (allRadii || p.id === selected?.id) ? [{
          type: 'Feature', properties: { color: color(p), trail: true },
          geometry: { type: 'LineString', coordinates: circleRing(p.lat, p.lon, p.maxKm) },
        }] : []),
      },
    };
  }, [list, selected?.id, spot, allRadii, t]);

  if (!bootstrap?.instance || !client || !active) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can change the named points." />;

  const select = (next: Selection) => {
    // A new point's spot moved: what's typed stays.
    if (!(next?.kind === 'new' && selection?.kind === 'new')) {
      setFields(namedPointFields(next?.kind === 'point' ? list.find((p) => p.id === next.id) : undefined));
    }
    setSelection(next);
    const to = next?.kind === 'point' ? list.find((p) => p.id === next.id) : null;
    const lngLat: [number, number] | null = to ? [to.lon, to.lat] : next?.kind === 'new' ? next.lngLat : null;
    if (lngLat) map.current?.reveal(lngLat, { bottom: sheetHeight });
  };
  // A write, then the list again (a failed one, say another admin deleted the point, too),
  // then what to select.
  const write = (failure: string, fn: () => Promise<Selection>) => run(failure, async () => {
    let next: Selection = selection;
    try {
      next = await fn();
    } finally {
      await points.reload();
    }
    setSelection(next);
  });

  const update = selected && namedPointRequest(fields);
  const create = spot && namedPointCreateRequest(fields, spot[1], spot[0]);
  const body = update ?? create;
  // A new point's problem shows once something's typed.
  const problem = typeof body === 'string' && (selected || fields.name !== BLANK.name || fields.radius !== BLANK.radius) ? body : null;
  const save = () => {
    if (selected && update && typeof update !== 'string') {
      write('Couldn’t save the point', async () => {
        await updateNamedPoint(client, selected.id, update);
        return selection;
      });
    } else if (create && typeof create !== 'string') {
      // The new point, selected under its name.
      write('Couldn’t add the point', async () => ({ kind: 'point', id: (await createNamedPoint(client, create)).id }));
    }
  };
  const remove = (p: NamedPoint) => confirmDestructive(run, 'Delete Named Point?', namedPointDeleteQuestion(p), 'Delete',
    'Couldn’t delete the point', async () => {
      try {
        await deleteNamedPoint(client, p.id);
        setSelection(null);
      } finally {
        await points.reload();
      }
    });

  const sheet = selected || spot ? {
    title: selected ? selected.name : 'New Point',
    summary: selected ? namedPointDetail(selected) : spot![1].toFixed(5) + ', ' + spot![0].toFixed(5),
    leading: (
      <Button label="Back to the list" systemImage="chevron.left" onPress={() => select(null)}
        modifiers={[buttonStyle('glass'), labelStyle('iconOnly')]} />
    ),
    actions: (
      <Button label={selected ? 'Save' : 'Add'} onPress={save}
        modifiers={[buttonStyle('glassProminent'), disabled(busy || typeof body === 'string')]} />
    ),
    content: (
      <>
        {/* Keyed by the point (a new one's spot can move), so its fields start from it. */}
        <PointFields key={selected ? selected.id : 'new'} fields={fields}
          onChange={(patch) => setFields((f) => ({ ...f, ...patch }))} problem={problem} busy={busy} />
        {selected && (
          <Section>
            <Button role="destructive" label="Delete Point" modifiers={[disabled(busy)]} onPress={() => remove(selected)} />
          </Section>
        )}
      </>
    ),
  } : {
    title: 'Named Points',
    summary: points.data ? namedPointsCount(list.length) : undefined,
    leading: undefined,
    actions: undefined,
    content: (
      <Section footer={<Text>{NAMED_POINTS_ABOUT + ' Tap the map to add a point there. Import and export GeoJSON on the web.'}</Text>}>
        <LoadedRows loaded={points} what="the named points">
          {(ps) => ps.length ? ps.map((p) => (
            <Button key={p.id} onPress={() => select({ kind: 'point', id: p.id })}>
              <DetailRow title={p.name} detail={namedPointDetail(p)} />
            </Button>
          )) : <DetailRow title="No named points yet" />}
        </LoadedRows>
      </Section>
    ),
  };

  return (
    <View style={{ flex: 1, backgroundColor: t['bg-base'] }}>
      {/* No title in the header: the sheet's carries it. */}
      <Stack.Screen options={{ title: '' }} />
      <LiveMap
        ref={map}
        basemaps={availableBasemaps(bootstrap)}
        overlays={bootstrap.overlays}
        origin={origin(active.host)}
        initialView={initialView(bootstrap.instance, [])}
        sheetHeight={sheetHeight}
        positions={features.positions}
        tracks={features.radii}
        tools={[{
          id: 'radii', icon: 'circle.dashed', label: allRadii ? 'Show the Selected Radius' : 'Show Every Radius',
          active: allRadii, onPress: () => setAllRadii(!allRadii),
        }]}
        // A dot selects its point. Elsewhere: back to the list from a saved point, else a new point there.
        onPress={(lngLat, zoom) => {
          if (busy) return;
          const hit = pointAt(list, lngLat, zoom);
          select(hit ? { kind: 'point', id: hit.id } : selected ? null : { kind: 'new', lngLat });
        }}
      />
      <MapSheet title={sheet.title} summary={sheet.summary} leading={sheet.leading} actions={sheet.actions} isPresented={focused}
        onHeight={setSheetHeight}
        // As it settles (but not full screen): the selected point into view above it.
        onDetent={(d) => { if (d !== 'large' && at) map.current?.reveal(at, { bottom: sheetDetentHeight(d, screen) }); }}>
        {sheet.content}
      </MapSheet>
    </View>
  );
}

/** The point's name and radius, as typed (core's NamedPointFields), and why it can't be saved. */
function PointFields({ fields, onChange, problem, busy }: {
  /** As typed; the text fields start from them. */
  fields: NamedPointFields;
  onChange: (patch: Partial<NamedPointFields>) => void;
  problem: string | null;
  busy: boolean;
}) {
  const nameField = useNativeState(fields.name);
  const radiusField = useNativeState(fields.radius);
  return (
    <Section footer={problem ? <Text>{problem}</Text> : undefined}>
      <LabeledContent label="Name">
        <TextField text={nameField} placeholder="Name" onTextChange={(name) => onChange({ name })} modifiers={[disabled(busy)]} />
      </LabeledContent>
      <LabeledContent label="Radius (km)">
        <TextField text={radiusField} placeholder="Default" onTextChange={(radius) => onChange({ radius })}
          modifiers={[keyboardType('decimal-pad'), disabled(busy)]} />
      </LabeledContent>
    </Section>
  );
}

/** The point whose dot is nearest a tap at lngLat, within TAP_REACH, or null. */
function pointAt(points: NamedPoint[], [lon, lat]: [number, number], zoom: number): NamedPoint | null {
  // Screen distances at the zoom: the map's bearing turns the plane but keeps them. Across
  // the antimeridian (the Aleutians), the short way round.
  const world = mercatorPixel(0, 180, zoom).x;
  const tap = mercatorPixel(lat, lon, zoom);
  let best: { p: NamedPoint; d: number } | null = null;
  for (const p of points) {
    const pt = mercatorPixel(p.lat, p.lon, zoom);
    const dx = Math.abs(pt.x - tap.x);
    const d = Math.hypot(Math.min(dx, world - dx), pt.y - tap.y);
    if (d <= TAP_REACH && (!best || d < best.d)) best = { p, d };
  }
  return best?.p ?? null;
}
