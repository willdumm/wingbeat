/**
 * The regions map editor's model, the web's and the app's: the regions as rings of shared
 * vertices, so a vertex two regions share moves with both, an edge they share gets a new
 * vertex in both, and a vertex dropped on another joins them. Each region is a ring of point
 * ids (a MultiPolygon is kept, but not editable here: its ring is null); `dirty` holds the
 * regions changed since they were loaded or saved, and `save` writes them.
 *
 * The editor works on screen positions (which vertex a tap or a drag is near), so the
 * methods that look for one take the screen distance as a function.
 */
import type { RegionRequest } from './api/regions-requests';
import { MAP_EDITOR_SELECTED } from './map-layers';
import { isHomeBaseName, pointInPolygon, type Ring } from './regions';

/** A vertex. */
export interface RegionPoint { lat: number; lon: number }

/** A region: `lid` names it in the editor, `dbId` on the server (null until it's first saved). */
export interface EditorRegion {
  lid: string;
  dbId: number | null;
  name: string;
  /** The vertices in order, not closed; null for a MultiPolygon. */
  ring: string[] | null;
}

/** One region as GET /api/regions gives it. */
export interface RegionInput {
  properties: { id?: number | null; Name?: string | null };
  geometry: { type: string; coordinates: unknown };
}

/** While a region is drawn: points near an existing vertex join it, and the first point again closes it. */
export const REGION_DRAW_HINT = 'Place the region’s corners. One placed on an existing corner joins it; place the first one again to close the region.';

/** Next to a region whose vertices other regions share. */
export const REGION_SHARED_HINT = 'Orange corners are shared with the regions next to this one, and move with them.';

/** A MultiPolygon region can't be selected. */
export const REGION_MULTIPOLYGON = 'This region is a MultiPolygon: change it by exporting and importing GeoJSON.';

/** A ring can't lose a vertex below three. */
export const REGION_MIN_VERTICES = 'A region needs at least 3 corners.';

/** The question before deleting a region. */
export const regionDeleteQuestion = (r: { name: string }): string =>
  r.name ? 'Delete “' + r.name + '”?' : 'Delete this new region?';

/** Under a region's name in a list: a home base, and its corners (or that it's a MultiPolygon). */
export function regionDetail(r: EditorRegion): string {
  const corners = r.ring ? r.ring.length + ' corners' : 'MultiPolygon';
  return isHomeBaseName(r.name) ? 'Home base · ' + corners : corners;
}

/** How many regions there are ("3 regions"). */
export const regionsCount = (n: number): string => (n === 1 ? '1 region' : n + ' regions');

/** How near (screen px) a dropped vertex must be to another to join it. */
export const REGION_MERGE_REACH = 14;

/** A region's polygon on the map, with its `lid` and how it's drawn (regionFillLayer, regionOutlineLayer). */
export interface RegionShape {
  type: 'Feature';
  properties: { lid: string; color: string; width: number };
  geometry: { type: 'Polygon'; coordinates: Ring[] };
}

/** Writes for `save`: POST /api/regions and PUT /api/regions/:id. */
export interface RegionWrites {
  create(body: RegionRequest): Promise<{ id: number }>;
  update(id: number, body: RegionRequest): Promise<unknown>;
}

/** Drops repeated neighbours (the last and first too). */
function dedupeRing(ring: string[]): string[] {
  const result: string[] = [];
  for (const pid of ring) if (result[result.length - 1] !== pid) result.push(pid);
  if (result.length > 1 && result[result.length - 1] === result[0]) result.pop();
  return result;
}

export class RegionTopology {
  readonly points = new Map<string, RegionPoint>();
  readonly regions: EditorRegion[] = [];
  /** The regions changed since they were loaded or saved, by lid. */
  readonly dirty = new Set<string>();
  /** Each vertex's regions, by lid. */
  private readonly users = new Map<string, Set<string>>();
  private nextPoint = 0;
  private nextRegion = 0;

  /** The regions from GET /api/regions' features; a vertex at the same place (to 1e-7°) in two is shared. */
  constructor(features: RegionInput[]) {
    const ids = new Map<string, string>();
    for (const f of features) {
      const lid = 'r' + this.nextRegion++;
      const dbId = f.properties.id ?? null;
      const name = f.properties.Name ?? '';
      if (f.geometry.type !== 'Polygon') {
        this.regions.push({ lid, dbId, name, ring: null });
        continue;
      }
      const ring: string[] = [];
      for (const [lon, lat] of (f.geometry.coordinates as Ring[])[0].slice(0, -1)) {
        const key = lon.toFixed(7) + ',' + lat.toFixed(7);
        let pid = ids.get(key);
        if (!pid) {
          pid = this.addPoint(lat, lon);
          ids.set(key, pid);
        }
        ring.push(pid);
        this.users.get(pid)!.add(lid);
      }
      this.regions.push({ lid, dbId, name, ring });
    }
  }

  region(lid: string): EditorRegion | undefined {
    return this.regions.find((r) => r.lid === lid);
  }

  /** Whether more than one region has the vertex. */
  isShared(pid: string): boolean {
    return (this.users.get(pid)?.size ?? 0) > 1;
  }

  /** Whether any of the region's vertices is another's too. */
  hasShared(lid: string): boolean {
    return !!this.region(lid)?.ring?.some((pid) => this.isShared(pid));
  }

  /** The region's polygon (a Polygon region's), closed. */
  polygon(lid: string): { type: 'Polygon'; coordinates: Ring[] } {
    const ring: Ring = this.region(lid)!.ring!.map((pid) => {
      const { lon, lat } = this.points.get(pid)!;
      return [lon, lat];
    });
    ring.push(ring[0]);
    return { type: 'Polygon', coordinates: [ring] };
  }

  /** Every Polygon region's shape, the selected one in MAP_EDITOR_SELECTED, wider, and on top. */
  shapes(selectedLid: string | null, color: string): RegionShape[] {
    const shapes = this.regions.filter((r) => r.ring).map((r): RegionShape => {
      const selected = r.lid === selectedLid;
      return {
        type: 'Feature',
        properties: { lid: r.lid, color: selected ? MAP_EDITOR_SELECTED : color, width: selected ? 2.5 : 1.5 },
        geometry: this.polygon(r.lid),
      };
    });
    return shapes.sort((a, b) => a.properties.width - b.properties.width);
  }

  /** The lid of a Polygon region containing the point (the selected one first), or null. */
  regionAt(lat: number, lon: number, selectedLid: string | null = null): string | null {
    const hits = this.regions.filter((r) => r.ring && pointInPolygon(lat, lon, this.polygon(r.lid).coordinates[0]));
    return (hits.find((r) => r.lid === selectedLid) ?? hits[0])?.lid ?? null;
  }

  /** The middle of edge i of the region's ring (from vertex i to the next). */
  edgeMidpoint(lid: string, i: number): RegionPoint {
    const ring = this.region(lid)!.ring!;
    const a = this.points.get(ring[i])!;
    const b = this.points.get(ring[(i + 1) % ring.length])!;
    return { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
  }

  /** The vertex (among pids, by default all of them) nearest on screen within reach px, other than except, or null. */
  nearestPoint(distance: (p: RegionPoint) => number, reach: number, except: string | null = null,
    pids: Iterable<string> = this.points.keys()): string | null {
    let best: string | null = null;
    let bestDistance = reach;
    for (const pid of pids) {
      if (pid === except) continue;
      const d = distance(this.points.get(pid)!);
      if (d < bestDistance) { best = pid; bestDistance = d; }
    }
    return best;
  }

  /** Moves a vertex, in every region that has it. */
  moveVertex(pid: string, lat: number, lon: number): void {
    const pt = this.points.get(pid)!;
    pt.lat = lat;
    pt.lon = lon;
    for (const lid of this.users.get(pid)!) this.dirty.add(lid);
  }

  /**
   * Joins a vertex into another (one dropped on it): every region that had pid has target
   * instead, except a ring that would drop below three, which keeps pid.
   */
  mergeInto(pid: string, target: string): void {
    const users = this.users.get(pid)!;
    for (const lid of [...users]) {
      const region = this.region(lid)!;
      const ring = dedupeRing(region.ring!.map((p) => (p === pid ? target : p)));
      if (ring.length < 3) continue;
      region.ring = ring;
      users.delete(lid);
      this.users.get(target)!.add(lid);
      this.dirty.add(lid);
    }
    this.dropIfUnused(pid);
  }

  /**
   * Adds a vertex at lat, lon on edge `edge` of the region's ring, and on that edge of any
   * region sharing it. Returns its id.
   */
  insertVertex(lid: string, edge: number, lat: number, lon: number): string {
    const ring = this.region(lid)!.ring!;
    const a = ring[edge];
    const b = ring[(edge + 1) % ring.length];
    const pid = this.addPoint(lat, lon);
    ring.splice(edge + 1, 0, pid);
    this.users.get(pid)!.add(lid);
    this.dirty.add(lid);
    for (const other of this.users.get(a)!) {
      if (other === lid || !this.users.get(b)!.has(other)) continue;
      const otherRing = this.region(other)!.ring!;
      const k = otherRing.findIndex((p, i) => {
        const next = otherRing[(i + 1) % otherRing.length];
        return (p === a && next === b) || (p === b && next === a);
      });
      if (k === -1) continue;
      otherRing.splice(k + 1, 0, pid);
      this.users.get(pid)!.add(other);
      this.dirty.add(other);
    }
    return pid;
  }

  /** Removes a vertex from one region, or says why it can't. */
  deleteVertex(lid: string, pid: string): string | null {
    const region = this.region(lid)!;
    if (region.ring!.length <= 3) return REGION_MIN_VERTICES;
    this.removeFromRing(region, pid);
    return null;
  }

  /** Removes a vertex from every region that has it; a ring at three keeps it, and the answer says how many did. */
  deleteVertexEverywhere(pid: string): string | null {
    let kept = 0;
    for (const lid of [...this.users.get(pid)!]) {
      const region = this.region(lid)!;
      if (region.ring!.length <= 3) kept++;
      else this.removeFromRing(region, pid);
    }
    return kept === 0 ? null : kept === 1 ? 'Still in 1 region, which has only 3 corners.' : 'Still in ' + kept + ' regions, which have only 3 corners.';
  }

  /** A new vertex in no region yet (one of a region being drawn). Returns its id. */
  addPoint(lat: number, lon: number): string {
    const pid = 'p' + this.nextPoint++;
    this.points.set(pid, { lat, lon });
    this.users.set(pid, new Set());
    return pid;
  }

  /** Drops a drawing's new vertices, those no region has. */
  discardDraft(pids: string[]): void {
    for (const pid of pids) this.dropIfUnused(pid);
  }

  /** A new, unnamed region with the ring drawn (three or more vertices). Returns its lid. */
  addRegion(ring: string[]): string {
    const lid = 'r' + this.nextRegion++;
    this.regions.push({ lid, dbId: null, name: '', ring: [...ring] });
    for (const pid of ring) this.users.get(pid)!.add(lid);
    this.dirty.add(lid);
    return lid;
  }

  /** Changes a region's name (trimmed). */
  rename(lid: string, name: string): void {
    const region = this.region(lid)!;
    if (name.trim() === region.name) return;
    region.name = name.trim();
    this.dirty.add(lid);
  }

  /** Takes a region out of the editor (once it's deleted on the server, or before it was ever saved). */
  removeRegion(lid: string): void {
    const region = this.region(lid)!;
    for (const pid of region.ring ?? []) {
      this.users.get(pid)?.delete(lid);
      this.dropIfUnused(pid);
    }
    this.regions.splice(this.regions.indexOf(region), 1);
    this.dirty.delete(lid);
  }

  /** Why the changed regions can't be saved, or null. */
  saveProblem(): string | null {
    return [...this.dirty].some((lid) => !this.region(lid)!.name) ? 'Name every region before saving.' : null;
  }

  /**
   * Writes the changed regions (a new one is created, and takes its id). Each is no longer
   * changed once its write succeeds; a failed one throws, after the others have finished.
   */
  async save(writes: RegionWrites): Promise<void> {
    const results = await Promise.allSettled([...this.dirty].map(async (lid) => {
      const region = this.region(lid)!;
      const body: RegionRequest = { name: region.name, geojson: this.polygon(lid) };
      if (region.dbId === null) region.dbId = (await writes.create(body)).id;
      else await writes.update(region.dbId, body);
      this.dirty.delete(lid);
    }));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  private removeFromRing(region: EditorRegion, pid: string): void {
    region.ring!.splice(region.ring!.indexOf(pid), 1);
    this.users.get(pid)!.delete(region.lid);
    this.dropIfUnused(pid);
    this.dirty.add(region.lid);
  }

  private dropIfUnused(pid: string): void {
    if (this.users.get(pid)?.size === 0) {
      this.points.delete(pid);
      this.users.delete(pid);
    }
  }
}
