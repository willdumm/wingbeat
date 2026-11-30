/**
 * Settings → Map Content → Regions (admin only), the web's regions map editor, with taps
 * where the web drags: the regions (GET /api/regions) on the full-screen map under a sheet,
 * as Named Points shows its points. The sheet lists them; a tap on a row or inside a region
 * selects it, and the sheet renames or deletes it while the map shows its corners and, between
 * them, the middle of each edge. A tap on a corner picks it, and the next tap moves it there
 * (onto another corner, joining them); a tap on an edge's middle adds a corner there and picks
 * it. Draw Region places a new region's corners one tap at a time, reusing a corner tapped
 * near, until the first one again (or Done) closes it.
 *
 * The regions are core's RegionTopology, the web editor's, so a corner two regions share
 * moves with both and an edge they share gets the new corner in both. Changes stay on the
 * phone until Save (in the sheet's header), which writes every changed region, as the web's
 * does; leaving the page saves them too, as the web's back does.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Alert, useWindowDimensions, View } from 'react-native';
import { Stack, useIsFocused } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { Button, LabeledContent, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { buttonStyle, disabled, labelStyle } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { createRegion, deleteRegion, getRegions, updateRegion } from '@wingbeat/core/api/regions';
import { availableBasemaps } from '@wingbeat/core/map-style';
import { MAP_EDITOR_ADDING, MAP_EDITOR_SELECTED } from '@wingbeat/core/map-layers';
import {
  REGION_DRAW_HINT, REGION_MULTIPOLYGON, REGION_SHARED_HINT, RegionTopology, regionDeleteQuestion, regionDetail, regionsCount,
  type EditorRegion, type RegionPoint,
} from '@wingbeat/core/region-editor';
import { regionDisplayName } from '@wingbeat/core/regions';
import { REGIONS_ABOUT } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { errorText, origin } from '@/lib/api';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow } from '@/lib/detail-row';
import { initialView } from '@/lib/live';
import { LiveMap, type LiveMapRef } from '@/lib/live-map';
import { LoadedRows } from '@/lib/loaded-rows';
import { nearestIndex, screenDistance, TAP_REACH } from '@/lib/map-hit';
import { MapSheet, sheetDetentHeight } from '@/lib/map-sheet';
import { Placeholder } from '@/lib/placeholder';
import { useTokens } from '@/lib/theme';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

/** The list; a region selected (and one of its corners picked to move); or a new region's corners so far. */
type Mode = { kind: 'list' } | { kind: 'region'; lid: string; corner: string | null } | { kind: 'draw'; ring: string[] };

const LIST: Mode = { kind: 'list' };
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const loadRegions = async (client: ApiClient) => new RegionTopology((await getRegions(client)).features);

/** A dot of editorDotLayer's. */
const dot = (p: RegionPoint, color: string, radius: number, opacity: number, width: number): GeoJSON.Feature =>
  ({ type: 'Feature', properties: { color, radius, opacity, width }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });

const regionTitle = (r: EditorRegion) => regionDisplayName(r.name) || 'New Region';

export default function RegionsScreen() {
  const t = useTokens();
  const focused = useIsFocused();
  const { active, client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const admin = bootstrap?.me.role === 'admin';
  const loaded = useLoaded(admin ? loadRegions : null);
  const topo = loaded.data;
  // The topology changes in place; each change draws again.
  const [version, changed] = useReducer((n: number) => n + 1, 0);
  const [busy, run] = useBusy();
  const map = useRef<LiveMapRef>(null);
  const { height: screen } = useWindowDimensions();
  const [sheetHeight, setSheetHeight] = useState<number>();
  const [mode, setMode] = useState<Mode>(LIST);
  useEffect(() => setMode(LIST), [topo]);

  const region = mode.kind === 'region' ? topo?.region(mode.lid) ?? null : null;
  const dirty = !!topo && topo.dirty.size > 0;

  const marks = useMemo(() => {
    if (!topo) return { regions: EMPTY, editor: EMPTY };
    const features: GeoJSON.Feature[] = [];
    const at = (pid: string) => topo.points.get(pid)!;
    if (mode.kind === 'region') {
      const ring = topo.region(mode.lid)!.ring!;
      ring.forEach((_, i) => features.push(dot(topo.edgeMidpoint(mode.lid, i), t['text-muted'], 4, 0.3, 1.5)));
      for (const pid of ring) features.push(dot(at(pid), topo.isShared(pid) ? MAP_EDITOR_SELECTED : t['accent'], 6, 0.9, 1));
      if (mode.corner) features.push(dot(at(mode.corner), MAP_EDITOR_ADDING, 13, 0.4, 2.5));
    } else if (mode.kind === 'draw') {
      // Every corner, to reuse; the edges so far; the first one larger once it closes the region.
      for (const p of topo.points.values()) features.push(dot(p, MAP_EDITOR_ADDING, 7, 0.25, 2));
      if (mode.ring.length > 1) {
        features.push({
          type: 'Feature', properties: { color: MAP_EDITOR_ADDING },
          geometry: { type: 'LineString', coordinates: mode.ring.map((pid) => [at(pid).lon, at(pid).lat]) },
        });
      }
      mode.ring.forEach((pid, i) => features.push(dot(at(pid), MAP_EDITOR_ADDING, i === 0 && mode.ring.length >= 3 ? 11 : 6, 0.9, 1)));
    }
    return {
      regions: { type: 'FeatureCollection' as const, features: topo.shapes(region?.lid ?? null, t['accent']) },
      editor: { type: 'FeatureCollection' as const, features },
    };
  }, [topo, version, mode, region?.lid, t]);

  // Leaving with changes saves them first (or, when they can't be, asks whether to drop them).
  const [leave, setLeave] = useState<(() => void) | null>(null);
  usePreventRemove(dirty && !leave, ({ repeat }) => {
    if (!topo || !client) return;
    const go = () => setLeave(() => repeat);
    const ask = (title: string, message: string) => Alert.alert(title, message, [
      { text: 'Keep Editing', style: 'cancel' },
      { text: 'Discard Changes', style: 'destructive', onPress: go },
    ]);
    const problem = topo.saveProblem();
    if (problem) { ask('The Regions Aren’t Saved', problem); return; }
    topo.save(writes(client)).then(go, (err) => { changed(); ask('Couldn’t Save the Regions', errorText(err)); });
  });
  useEffect(() => { leave?.(); }, [leave]);

  if (!bootstrap?.instance || !client || !active) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can change the regions." />;

  const select = (lid: string) => {
    const r = topo?.region(lid);
    if (!r?.ring) { Alert.alert('Can’t Change This Region Here', REGION_MULTIPOLYGON); return; }
    setMode({ kind: 'region', lid, corner: null });
    const ring = topo!.polygon(lid).coordinates[0];
    const lons = ring.map(([x]) => x), lats = ring.map(([, y]) => y);
    map.current?.fitBounds([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], { bottom: sheetHeight });
  };
  const change = (fn: () => void) => { fn(); changed(); };
  const problemAlert = (problem: string | null) => { if (problem) Alert.alert('Can’t Delete the Corner', problem); };

  const save = () => run('Couldn’t save the regions', async () => {
    try {
      await topo!.save(writes(client));
    } finally {
      changed();
    }
  });
  const saveButton = dirty && (
    <Button label="Save" onPress={save} modifiers={[buttonStyle('glassProminent'), disabled(busy || !!topo?.saveProblem())]} />
  );
  const finishDraw = (ring: string[]) => {
    const lid = topo!.addRegion(ring);
    changed();
    setMode({ kind: 'region', lid, corner: null });
  };

  // A tap: in a drawing, a corner (an existing one, if near); on a selected region, a corner
  // picked, moved or added; elsewhere, the region there selected, or the list again.
  const press = (lngLat: [number, number], zoom: number) => {
    if (busy || !topo) return;
    const [lon, lat] = lngLat;
    const distance = (p: RegionPoint) => screenDistance(lngLat, p, zoom);
    if (mode.kind === 'draw') {
      const near = topo.nearestPoint(distance, TAP_REACH);
      if (near && near === mode.ring[0] && mode.ring.length >= 3) { finishDraw(mode.ring); return; }
      if (near && mode.ring.includes(near)) return;
      setMode({ kind: 'draw', ring: [...mode.ring, near ?? topo.addPoint(lat, lon)] });
      return;
    }
    if (mode.kind === 'region') {
      const ring = topo.region(mode.lid)!.ring!;
      if (mode.corner) {
        const corner = mode.corner;
        if (distance(topo.points.get(corner)!) > TAP_REACH) {
          const onto = topo.nearestPoint(distance, TAP_REACH, corner);
          change(() => (onto ? topo.mergeInto(corner, onto) : topo.moveVertex(corner, lat, lon)));
        }
        setMode({ ...mode, corner: null });
        return;
      }
      const corner = topo.nearestPoint(distance, TAP_REACH, null, ring);
      if (corner) { setMode({ ...mode, corner }); return; }
      const edge = nearestIndex(ring.map((_, i) => topo.edgeMidpoint(mode.lid, i)), lngLat, zoom);
      if (edge !== -1) {
        const mid = topo.edgeMidpoint(mode.lid, edge);
        let added = '';
        change(() => { added = topo.insertVertex(mode.lid, edge, mid.lat, mid.lon); });
        setMode({ ...mode, corner: added });
        return;
      }
    }
    const hit = topo.regionAt(lat, lon, region?.lid ?? null);
    if (hit && hit !== region?.lid) select(hit);
    else if (!hit) setMode(LIST);
  };

  const sheet = topo && mode.kind === 'draw' ? {
    title: 'New Region',
    summary: mode.ring.length === 1 ? '1 corner' : mode.ring.length + ' corners',
    leading: (
      <Button label="Cancel" systemImage="xmark" modifiers={[buttonStyle('glass'), labelStyle('iconOnly')]}
        onPress={() => { topo.discardDraft(mode.ring); setMode(LIST); }} />
    ),
    actions: (
      <Button label="Done" onPress={() => finishDraw(mode.ring)}
        modifiers={[buttonStyle('glassProminent'), disabled(mode.ring.length < 3)]} />
    ),
    content: (
      <Section footer={<Text>{REGION_DRAW_HINT + ' Done closes it too.'}</Text>}>
        <Button label="Undo Last Corner" modifiers={[disabled(!mode.ring.length)]} onPress={() => {
          const ring = mode.ring.slice(0, -1);
          topo.discardDraft(mode.ring.slice(-1));
          setMode({ kind: 'draw', ring });
        }} />
      </Section>
    ),
  } : topo && region && mode.kind === 'region' ? {
    title: regionTitle(region),
    summary: regionDetail(region),
    leading: (
      <Button label="Back to the list" systemImage="chevron.left" onPress={() => setMode(LIST)}
        modifiers={[buttonStyle('glass'), labelStyle('iconOnly')]} />
    ),
    actions: saveButton,
    content: (
      <>
        <NameField key={region.lid} name={region.name} busy={busy} problem={dirty ? topo.saveProblem() : null}
          onChange={(name) => change(() => topo.rename(region.lid, name))} />
        {mode.corner ? (
          <Section title="Corner" footer={<Text>Tap the map to move this corner there, or onto another corner to join them.</Text>}>
            {topo.isShared(mode.corner) ? (
              <>
                <Button role="destructive" label="Remove from This Region" modifiers={[disabled(busy)]}
                  onPress={() => change(() => { problemAlert(topo.deleteVertex(region.lid, mode.corner!)); setMode({ ...mode, corner: null }); })} />
                <Button role="destructive" label="Delete from Every Region" modifiers={[disabled(busy)]}
                  onPress={() => change(() => { problemAlert(topo.deleteVertexEverywhere(mode.corner!)); setMode({ ...mode, corner: null }); })} />
              </>
            ) : (
              <Button role="destructive" label="Delete Corner" modifiers={[disabled(busy)]}
                onPress={() => change(() => { problemAlert(topo.deleteVertex(region.lid, mode.corner!)); setMode({ ...mode, corner: null }); })} />
            )}
          </Section>
        ) : (
          <Section footer={<Text>{'Tap a corner to move or delete it, or the middle of an edge to add one there.' + (topo.hasShared(region.lid) ? ' ' + REGION_SHARED_HINT : '')}</Text>}>
            <Button role="destructive" label="Delete Region" modifiers={[disabled(busy)]} onPress={() =>
              confirmDestructive(run, 'Delete Region?', regionDeleteQuestion(region), 'Delete', 'Couldn’t delete the region', async () => {
                if (region.dbId !== null) await deleteRegion(client, region.dbId);
                change(() => topo.removeRegion(region.lid));
                setMode(LIST);
              })} />
          </Section>
        )}
      </>
    ),
  } : {
    title: 'Regions',
    summary: topo ? regionsCount(topo.regions.length) : undefined,
    leading: undefined,
    actions: saveButton,
    content: (
      <>
        <Section footer={<Text>{REGIONS_ABOUT + ' Import and export GeoJSON on the web.'}</Text>}>
          <LoadedRows loaded={loaded} what="the regions">
            {(rs) => rs.regions.length ? [...rs.regions].sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
              <Button key={r.lid} onPress={() => select(r.lid)}>
                <DetailRow title={regionTitle(r)} detail={regionDetail(r) + (rs.dirty.has(r.lid) ? ' · Not saved' : '')} />
              </Button>
            )) : <DetailRow title="No regions yet" />}
          </LoadedRows>
        </Section>
        {topo && (
          <Section>
            <Button label="Draw Region" systemImage="pencil.and.outline" modifiers={[disabled(busy)]}
              onPress={() => setMode({ kind: 'draw', ring: [] })} />
          </Section>
        )}
      </>
    ),
  };
  // Where the sheet keeps the map: the picked corner, or the selected region's first.
  const at = mode.kind === 'region' && topo ? topo.points.get(mode.corner ?? topo.region(mode.lid)!.ring![0]) : null;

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
        positions={EMPTY}
        tracks={EMPTY}
        regions={marks.regions}
        editorMarks={marks.editor}
        onPress={press}
      />
      <MapSheet title={sheet.title} summary={sheet.summary} leading={sheet.leading} actions={sheet.actions || undefined}
        isPresented={focused} onHeight={setSheetHeight}
        onDetent={(d) => { if (d !== 'large' && at) map.current?.reveal([at.lon, at.lat], { bottom: sheetDetentHeight(d, screen) }); }}>
        {sheet.content}
      </MapSheet>
    </View>
  );
}

/** Save's writes, through the account's client. */
const writes = (client: ApiClient) => ({
  create: (body: Parameters<typeof createRegion>[1]) => createRegion(client, body),
  update: (id: number, body: Parameters<typeof updateRegion>[2]) => updateRegion(client, id, body),
});

/** The region's name, as typed, and why the changes can't be saved. */
function NameField({ name, onChange, problem, busy }: {
  /** As stored; the text field starts from it. */
  name: string;
  onChange: (name: string) => void;
  problem: string | null;
  busy: boolean;
}) {
  const field = useNativeState(name);
  return (
    <Section footer={problem ? <Text>{problem}</Text> : undefined}>
      <LabeledContent label="Name">
        <TextField text={field} placeholder="Kodiak (Base)" onTextChange={onChange} modifiers={[disabled(busy)]} />
      </LabeledContent>
    </Section>
  );
}
