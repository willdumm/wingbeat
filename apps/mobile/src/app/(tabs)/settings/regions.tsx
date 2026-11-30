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
 *
 * Every tap uses TAP_REACH, a fingertip's, where the web has a reach each for snapping a
 * drawn corner and for joining a dragged one (a mouse is more precise than a finger).
 */
import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { Alert, useWindowDimensions, View } from 'react-native';
import { Stack, useIsFocused } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { Button, LabeledContent, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { buttonStyle, disabled, labelStyle } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { createRegion, deleteRegion, getRegions, updateRegion } from '@wingbeat/core/api/regions';
import { plural } from '@wingbeat/core/format';
import { availableBasemaps } from '@wingbeat/core/map-style';
import { MAP_EDITOR_ADDING, MAP_EDITOR_SELECTED } from '@wingbeat/core/map-layers';
import { lineFeature, pointFeature } from '@wingbeat/core/map-features';
import {
  REGION_DRAW_HINT, REGION_NOT_EDITABLE, REGION_SHARED_HINT, RegionTopology, regionDeleteQuestion, regionDetail, regionsCount,
  type EditorRegion, type RegionPoint,
} from '@wingbeat/core/region-editor';
import { regionDisplayName } from '@wingbeat/core/regions';
import { REGIONS_ABOUT } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { errorText, origin } from '@/lib/api';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow } from '@/lib/detail-row';
import { EMPTY_COLLECTION, initialView } from '@/lib/live';
import { LiveMap, type LiveMapRef } from '@/lib/live-map';
import { LoadedRows } from '@/lib/loaded-rows';
import { nearestIndex, screenDistance, TAP_REACH } from '@/lib/map-hit';
import { MapSheet, sheetDetentHeight } from '@/lib/map-sheet';
import { Placeholder } from '@/lib/placeholder';
import { useTokens } from '@/lib/theme';
import { confirmDestructive, useBusy, type RunAction } from '@/lib/use-busy';
import { useLoaded, type Loaded } from '@/lib/use-loaded';

/** The list; a region selected (and one of its corners picked to move); or a new region's corners so far. */
type Mode = { kind: 'list' } | { kind: 'region'; lid: string; corner: string | null } | { kind: 'draw'; ring: string[] };
type RegionMode = Extract<Mode, { kind: 'region' }>;

const LIST: Mode = { kind: 'list' };

const loadRegions = async (client: ApiClient) => new RegionTopology((await getRegions(client)).features);

/** A dot of editorDotLayer's. */
const dot = (p: RegionPoint, color: string, radius: number, opacity: number, width: number): GeoJSON.Feature =>
  pointFeature(p, { color, radius, opacity, width });

const regionTitle = (r: EditorRegion) => regionDisplayName(r.name) || 'New Region';

/** A tap on the map, and the screen distance from it to a place. */
interface Tap { lngLat: [number, number]; zoom: number; distance: (p: RegionPoint) => number }

/** What the sheet shows: MapSheet's header, and its Sections. */
interface Sheet { title: string; summary?: string; leading?: ReactNode; actions?: ReactNode; content: ReactNode }

/** What the sheets work with: the regions, the screen's mode and busy state, and its actions. */
interface Editor {
  topo: RegionTopology;
  client: ApiClient;
  busy: boolean;
  run: RunAction;
  setMode: (mode: Mode) => void;
  /** Runs an edit of the topology, and draws again; returns the edit's result. */
  change: <T>(fn: () => T) => T;
  select: (lid: string) => void;
  finishDraw: (ring: string[]) => void;
}

export default function RegionsScreen() {
  const t = useTokens();
  const focused = useIsFocused();
  const { active, client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const admin = isAdmin(bootstrap);
  const loaded = useLoaded(admin ? loadRegions : null);
  const topo = loaded.data;
  // The topology changes in place; each change draws again.
  const [version, changed] = useReducer((n: number) => n + 1, 0);
  const [busy, run] = useBusy();
  const map = useRef<LiveMapRef>(null);
  const { height: screen } = useWindowDimensions();
  const [sheetHeight, setSheetHeight] = useState<number>();
  // The mode belongs to the topology it was set on: a new one (another account's, say) starts
  // at the list, and with it go a drawing's corners, which only the old one held.
  const [modeOn, setModeOn] = useState<{ topo: RegionTopology | null; mode: Mode }>({ topo, mode: LIST });
  const mode = modeOn.topo === topo ? modeOn.mode : LIST;
  const setMode = (next: Mode) => setModeOn({ topo, mode: next });

  const region = mode.kind === 'region' ? topo?.region(mode.lid) ?? null : null;
  const dirty = !!topo && topo.dirty.size > 0;

  const marks = useMemo(() => {
    if (!topo) return { regions: EMPTY_COLLECTION, editor: EMPTY_COLLECTION };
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
        features.push(lineFeature(mode.ring.map(at), { color: MAP_EDITOR_ADDING }));
      }
      mode.ring.forEach((pid, i) => features.push(dot(at(pid), MAP_EDITOR_ADDING, i === 0 && mode.ring.length >= 3 ? 11 : 6, 0.9, 1)));
    }
    return {
      regions: { type: 'FeatureCollection' as const, features: topo.shapes(region?.lid ?? null, t['accent']) },
      editor: { type: 'FeatureCollection' as const, features },
    };
  }, [topo, version, mode, region?.lid, t]);

  // Leaving with changes saves them first (busy meanwhile, so taps don't edit), or, when they
  // can't be, asks whether to drop them. The leave itself can't be repeated from here, since
  // the changes would block it again: `go` stores it, which stops blocking, and the effect
  // repeats it once that has rendered.
  const [leave, setLeave] = useState<(() => void) | null>(null);
  usePreventRemove(dirty && !leave, ({ repeat }) => {
    // Another action is out (a save on top of it would be a second): stay.
    if (busy) return;
    const go = () => setLeave(() => repeat);
    if (!topo || !client) { go(); return; }
    const ask = (title: string, message: string) => Alert.alert(title, message, [
      { text: 'Keep Editing', style: 'cancel' },
      { text: 'Discard Changes', style: 'destructive', onPress: go },
    ]);
    const problem = topo.saveProblem();
    if (problem) { ask('The Regions Aren’t Saved', problem); return; }
    void run('Couldn’t save the regions', async () => {
      try {
        await topo.save(writes(client));
      } catch (err) {
        changed();
        ask('Couldn’t Save the Regions', errorText(err));
        return;
      }
      go();
    });
  });
  useEffect(() => { leave?.(); }, [leave]);

  if (!bootstrap?.instance || !client || !active) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can change the regions." />;

  const select = (lid: string) => {
    const r = topo?.region(lid);
    if (!r?.ring) { Alert.alert('Can’t Change This Region Here', REGION_NOT_EDITABLE); return; }
    setMode({ kind: 'region', lid, corner: null });
    const ring = topo!.polygon(lid).coordinates[0];
    const lons = ring.map(([x]) => x), lats = ring.map(([, y]) => y);
    map.current?.fitBounds([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], { bottom: sheetHeight });
  };
  const change = <T,>(fn: () => T): T => { const result = fn(); changed(); return result; };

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
  const editor: Editor | null = topo && { topo, client, busy, run, setMode, change, select, finishDraw };

  // A tap: in a drawing, a corner; on a selected region, a corner picked, moved or added;
  // elsewhere (or away from the selected region's corners and edges), the region there.
  const press = (lngLat: [number, number], zoom: number) => {
    if (busy || !editor) return;
    const tap: Tap = { lngLat, zoom, distance: (p) => screenDistance(lngLat, p, zoom) };
    if (mode.kind === 'draw') pressDraw(editor, mode.ring, tap);
    else if (mode.kind !== 'region' || !pressRegion(editor, mode, tap)) pressElsewhere(editor, region?.lid ?? null, tap);
  };

  const sheet = editor && mode.kind === 'draw' ? drawSheet(editor, mode.ring)
    : editor && region && mode.kind === 'region' ? regionSheet(editor, region, mode)
    : listSheet(loaded, editor);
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
        positions={EMPTY_COLLECTION}
        tracks={EMPTY_COLLECTION}
        regions={marks.regions}
        editorMarks={marks.editor}
        onPress={press}
      />
      {/* A sheet without actions of its own (not a drawing's Done) has Save, while there are changes. */}
      <MapSheet title={sheet.title} summary={sheet.summary} leading={sheet.leading} actions={(sheet.actions ?? saveButton) || undefined}
        isPresented={focused} onHeight={setSheetHeight}
        onDetent={(d) => { if (d !== 'large' && at) map.current?.reveal([at.lon, at.lat], { bottom: sheetDetentHeight(d, screen) }); }}>
        {sheet.content}
      </MapSheet>
    </View>
  );
}

/** A tap while drawing: a corner there (an existing one, if near), or the first one again closing the region. */
function pressDraw({ topo, setMode, finishDraw }: Editor, ring: string[], tap: Tap) {
  const near = topo.nearestPoint(tap.distance, TAP_REACH);
  if (near && near === ring[0] && ring.length >= 3) { finishDraw(ring); return; }
  if (near && ring.includes(near)) return;
  const [lon, lat] = tap.lngLat;
  setMode({ kind: 'draw', ring: [...ring, near ?? topo.addPoint(lat, lon)] });
}

/**
 * A tap on a selected region's map: the picked corner moved there (or joined onto the corner
 * there), a corner picked, or one added on the edge whose middle it's on. Returns false when
 * it's none of these, for pressElsewhere.
 */
function pressRegion({ topo, setMode, change }: Editor, mode: RegionMode, tap: Tap): boolean {
  const { corner, lid } = mode;
  if (corner) {
    if (tap.distance(topo.points.get(corner)!) > TAP_REACH) {
      const onto = topo.nearestPoint(tap.distance, TAP_REACH, corner);
      const [lon, lat] = tap.lngLat;
      change(() => {
        if (!onto) { topo.moveVertex(corner, lat, lon); return; }
        const problem = topo.mergeInto(corner, onto);
        if (problem) Alert.alert('Can’t Join the Corners', problem);
      });
    }
    setMode({ ...mode, corner: null });
    return true;
  }
  const ring = topo.region(lid)!.ring!;
  const picked = topo.nearestPoint(tap.distance, TAP_REACH, null, ring);
  if (picked) { setMode({ ...mode, corner: picked }); return true; }
  const edge = nearestIndex(ring.map((_, i) => topo.edgeMidpoint(lid, i)), tap.lngLat, tap.zoom);
  if (edge === -1) return false;
  const mid = topo.edgeMidpoint(lid, edge);
  setMode({ ...mode, corner: change(() => topo.insertVertex(lid, edge, mid.lat, mid.lon)) });
  return true;
}

/** A tap away from a selected region's corners: the region there selected, or the list again. */
function pressElsewhere({ topo, setMode, select }: Editor, selectedLid: string | null, tap: Tap) {
  const [lon, lat] = tap.lngLat;
  const hit = topo.regionAt(lat, lon, selectedLid);
  if (hit && hit !== selectedLid) select(hit);
  else if (!hit) setMode(LIST);
}

/** While a region is drawn: its corners so far, Cancel, Done and Undo. */
function drawSheet({ topo, setMode, finishDraw }: Editor, ring: string[]): Sheet {
  return {
    title: 'New Region',
    summary: plural(ring.length, 'corner', 'corners'),
    leading: (
      <Button label="Cancel" systemImage="xmark" modifiers={[buttonStyle('glass'), labelStyle('iconOnly')]}
        onPress={() => { topo.discardDraft(ring); setMode(LIST); }} />
    ),
    actions: (
      <Button label="Done" onPress={() => finishDraw(ring)}
        modifiers={[buttonStyle('glassProminent'), disabled(ring.length < 3)]} />
    ),
    content: (
      <Section footer={<Text>{REGION_DRAW_HINT + ' Done closes it too.'}</Text>}>
        <Button label="Undo Last Corner" modifiers={[disabled(!ring.length)]} onPress={() => {
          topo.discardDraft(ring.slice(-1));
          setMode({ kind: 'draw', ring: ring.slice(0, -1) });
        }} />
      </Section>
    ),
  };
}

/** A selected region: its name, and Delete Region, or (with a corner picked) that corner's deletes. */
function regionSheet(editor: Editor, region: EditorRegion, mode: RegionMode): Sheet {
  const { topo, client, busy, run, setMode, change } = editor;
  const { corner } = mode;
  // A corner delete, and why it couldn't, if it couldn't.
  const deleteCorner = (fn: () => string | null) => change(() => {
    const problem = fn();
    if (problem) Alert.alert('Can’t Delete the Corner', problem);
    setMode({ ...mode, corner: null });
  });
  const cornerButton = (label: string, fn: () => string | null) => (
    <Button role="destructive" label={label} modifiers={[disabled(busy)]} onPress={() => deleteCorner(fn)} />
  );
  return {
    title: regionTitle(region),
    summary: regionDetail(region),
    leading: (
      <Button label="Back to the list" systemImage="chevron.left" onPress={() => setMode(LIST)}
        modifiers={[buttonStyle('glass'), labelStyle('iconOnly')]} />
    ),
    content: (
      <>
        <NameField key={region.lid} name={region.name} busy={busy} problem={topo.saveProblem()}
          onChange={(name) => change(() => topo.rename(region.lid, name))} />
        {corner ? (
          <Section title="Corner" footer={<Text>Tap the map to move this corner there, or onto another corner to join them.</Text>}>
            {topo.isShared(corner) ? (
              <>
                {cornerButton('Remove from This Region', () => topo.deleteVertex(region.lid, corner))}
                {cornerButton('Delete from Every Region', () => topo.deleteVertexEverywhere(corner))}
              </>
            ) : cornerButton('Delete Corner', () => topo.deleteVertex(region.lid, corner))}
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
  };
}

/** The regions, by the name shown, with Draw Region (and why the changes can't be saved, if they can't). */
function listSheet(loaded: Loaded<RegionTopology>, editor: Editor | null): Sheet {
  const problem = editor?.topo.saveProblem();
  return {
    title: 'Regions',
    summary: editor ? regionsCount(editor.topo.regions.length) : undefined,
    content: (
      <>
        <Section footer={<Text>{REGIONS_ABOUT + ' Import and export GeoJSON on the web.'}</Text>}>
          <LoadedRows loaded={loaded} what="the regions">
            {(rs) => rs.regions.length ? [...rs.regions].sort((a, b) => regionTitle(a).localeCompare(regionTitle(b))).map((r) => (
              <Button key={r.lid} onPress={() => editor?.select(r.lid)}>
                <DetailRow title={regionTitle(r)} detail={regionDetail(r) + (rs.dirty.has(r.lid) ? ' · Not saved' : '')} />
              </Button>
            )) : <DetailRow title="No regions yet" />}
          </LoadedRows>
        </Section>
        {editor && (
          <Section footer={problem ? <Text>{problem}</Text> : undefined}>
            <Button label="Draw Region" systemImage="pencil.and.outline" modifiers={[disabled(editor.busy)]}
              onPress={() => editor.setMode({ kind: 'draw', ring: [] })} />
          </Section>
        )}
      </>
    ),
  };
}

/** Save's writes, through the account's client. */
const writes = (client: ApiClient) => ({
  create: (body: Parameters<typeof createRegion>[1]) => createRegion(client, body),
  update: (id: number, body: Parameters<typeof updateRegion>[2]) => updateRegion(client, id, body),
});

/** The region's name, as typed, and why the changes can't be saved (or that a blank name isn't taken). */
function NameField({ name, onChange, problem, busy }: {
  /** As stored; the text field starts from it. */
  name: string;
  onChange: (name: string) => void;
  problem: string | null;
  busy: boolean;
}) {
  const field = useNativeState(name);
  const [blank, setBlank] = useState(!name);
  // RegionTopology.rename ignores a blank name, so the region keeps its own.
  const note = problem ?? (blank && name ? `A blank name isn’t saved: the region stays “${name}”.` : null);
  return (
    <Section footer={note ? <Text>{note}</Text> : undefined}>
      <LabeledContent label="Name">
        <TextField text={field} placeholder="Kodiak (Base)" modifiers={[disabled(busy)]}
          onTextChange={(text) => { setBlank(!text.trim()); onChange(text); }} />
      </LabeledContent>
    </Section>
  );
}
