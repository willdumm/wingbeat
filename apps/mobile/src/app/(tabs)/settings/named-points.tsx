/**
 * Settings → Map Content → Named Points (admin only), the web's named-points map editor: the
 * points (GET /api/named-points; core's namedPointsList) as dots on the full-screen map, the
 * selected one's radius drawn around it (with Show Every Radius, each one's), and a sheet over
 * the map, as Maps shows a place. The sheet lists the points by name with their radius
 * (namedPointDetail); a tap on a row, or on a dot, selects that point, and the sheet then
 * edits its name and radius or deletes it. A tap anywhere else on the map places a new point
 * there, which the sheet names and adds. Writes send core's namedPointRequest and
 * namedPointCreateRequest, as the web's, and the list is loaded again after each one.
 */
import { useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Stack, useIsFocused } from 'expo-router';
import { Button, LabeledContent, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { buttonStyle, disabled, keyboardType, labelStyle } from '@expo/ui/swift-ui/modifiers';
import {
  createNamedPoint, deleteNamedPoint, getNamedPoints, updateNamedPoint, type NamedPointCreateRequest,
} from '@wingbeat/core/api/named-points';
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

/** A saved point picked, or a spot picked for a new one ([lon, lat]). */
type Selection = { id: number } | { lngLat: [number, number] } | null;

const loadPoints = async (client: Parameters<typeof getNamedPoints>[0]) => namedPointsList(await getNamedPoints(client));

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
  const [fields, setFields] = useState<NamedPointFields>(namedPointFields());
  const [allRadii, setAllRadii] = useState(false);

  const list = points.data ?? [];
  const selected = selection && 'id' in selection ? list.find((p) => p.id === selection.id) ?? null : null;
  const spot = selection && 'lngLat' in selection ? selection.lngLat : null;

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
        features: list.filter((p) => p.maxKm && (allRadii || p.id === selected?.id)).map((p): GeoJSON.Feature => ({
          type: 'Feature', properties: { color: color(p), trail: true },
          geometry: { type: 'LineString', coordinates: circleRing(p.lat, p.lon, p.maxKm!) },
        })),
      },
    };
  }, [list, selected?.id, spot, allRadii, t]);

  if (!bootstrap?.instance || !client || !active) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can change the named points." />;

  const select = (next: Selection) => {
    setSelection(next);
    const p = next && 'id' in next ? list.find((q) => q.id === next.id) : undefined;
    setFields(namedPointFields(p));
    const at = p ? [p.lon, p.lat] as [number, number] : next && 'lngLat' in next ? next.lngLat : null;
    if (at) map.current?.reveal(at, { bottom: sheetHeight });
  };
  // A write, then the list again; a failed one (another admin deleted the point) reloads it too.
  const write = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } finally {
      await points.reload();
    }
  };
  const body = selected ? namedPointRequest(fields) : spot ? namedPointCreateRequest(fields, spot[1], spot[0]) : null;
  const problem = typeof body === 'string' ? body : null;
  // A new point stays selected, under its name.
  const save = () => {
    if (!body || typeof body === 'string') return;
    const sent = body;
    run(selected ? 'Couldn’t save the point' : 'Couldn’t add the point', () => write(async () => {
      if (selected) await updateNamedPoint(client, selected.id, sent);
      else setSelection({ id: (await createNamedPoint(client, sent as NamedPointCreateRequest)).id });
    }));
  };
  const remove = (p: NamedPoint) => confirmDestructive(run, 'Delete Named Point?', namedPointDeleteQuestion(p), 'Delete',
    'Couldn’t delete the point', () => write(async () => {
      await deleteNamedPoint(client, p.id);
      setSelection(null);
    }));

  const closeButton = (
    <Button label="Back to the list" systemImage="chevron.left" onPress={() => select(null)}
      modifiers={[buttonStyle('glass'), labelStyle('iconOnly')]} />
  );
  const saveButton = (
    <Button label={selected ? 'Save' : 'Add'} onPress={save} modifiers={[buttonStyle('glassProminent'), disabled(busy || !!problem)]} />
  );
  const sheet = selected || spot ? {
    title: selected ? selected.name : 'New Point',
    summary: selected ? namedPointDetail(selected) : spot![1].toFixed(5) + ', ' + spot![0].toFixed(5),
    leading: closeButton,
    actions: saveButton,
    content: (
      <>
        {/* Keyed by the selection, so its fields start from the point picked. */}
        <PointFields key={selected ? selected.id : spot!.join(',')} fields={fields} onChange={setFields} problem={problem} busy={busy} />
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
    content: (
      <Section footer={<Text>{NAMED_POINTS_ABOUT + ' Tap the map to add a point there. Import and export GeoJSON on the web.'}</Text>}>
        <LoadedRows loaded={points} what="the named points">
          {(ps) => ps.length ? ps.map((p) => (
            <Button key={p.id} onPress={() => select({ id: p.id })}>
              <DetailRow title={p.name} detail={namedPointDetail(p)} />
            </Button>
          )) : <DetailRow title="No named points yet" />}
        </LoadedRows>
      </Section>
    ),
  };

  return (
    <View style={{ flex: 1, backgroundColor: t['bg-base'] }}>
      {/* The sheet heads the screen. */}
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
        // A dot selects its point; anywhere else, a new point goes there.
        onPress={(lngLat, zoom) => {
          if (busy) return;
          const hit = pointAt(list, lngLat, zoom);
          select(hit ? { id: hit.id } : { lngLat });
        }}
      />
      <MapSheet title={sheet.title} summary={sheet.summary} leading={'leading' in sheet ? sheet.leading : undefined}
        actions={'actions' in sheet ? sheet.actions : undefined} isPresented={focused}
        onHeight={setSheetHeight}
        // As it settles (but not full screen): the selected point into view above it.
        onDetent={(d) => {
          const at = selected ? [selected.lon, selected.lat] as [number, number] : spot;
          if (d !== 'large' && at) map.current?.reveal(at, { bottom: sheetDetentHeight(d, screen) });
        }}>
        {sheet.content}
      </MapSheet>
    </View>
  );
}

/** The point's name and radius, as typed (core's NamedPointFields), and why it can't be saved. */
function PointFields({ fields, onChange, problem, busy }: {
  /** As typed; the text fields start from them. */
  fields: NamedPointFields;
  onChange: (f: NamedPointFields) => void;
  problem: string | null;
  busy: boolean;
}) {
  const nameField = useNativeState(fields.name);
  const radiusField = useNativeState(fields.radius);
  const set = (key: keyof NamedPointFields) => (value: string) => onChange({ ...fields, [key]: value });
  return (
    <Section footer={problem ? <Text>{problem}</Text> : undefined}>
      <LabeledContent label="Name">
        <TextField text={nameField} placeholder="Name" onTextChange={set('name')} modifiers={[disabled(busy)]} />
      </LabeledContent>
      <LabeledContent label="Radius (km)">
        <TextField text={radiusField} placeholder="Default" onTextChange={set('radius')}
          modifiers={[keyboardType('decimal-pad'), disabled(busy)]} />
      </LabeledContent>
    </Section>
  );
}

/** The point whose dot is nearest a tap at lngLat, within TAP_REACH, or null. */
function pointAt(points: NamedPoint[], [lon, lat]: [number, number], zoom: number): NamedPoint | null {
  // Screen distances at the zoom: the map's bearing turns the plane but keeps them.
  const tap = mercatorPixel(lat, lon, zoom);
  let best: { p: NamedPoint; d: number } | null = null;
  for (const p of points) {
    const at = mercatorPixel(p.lat, p.lon, zoom);
    const d = Math.hypot(at.x - tap.x, at.y - tap.y);
    if (d <= TAP_REACH && (!best || d < best.d)) best = { p, d };
  }
  return best?.p ?? null;
}
