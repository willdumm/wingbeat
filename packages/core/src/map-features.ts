/**
 * What both clients' maps draw, as GeoJSON for map-layers.ts's layers: flights' tracks with
 * their start and end dots, a day's flights with their numbers, ground trails, the analytics
 * map's heat, lines and region outlines, and the bounds the map fits. Coordinates are [lon, lat].
 */
import type { AccountingFlight } from './accounting';
import { endpointHeatPoints, interpolateRoutePoints, type EndpointWeighting } from './analytics';
import { dayFlightNumbers, type GroundTrail } from './live';
import { regionDisplayName, type Regions } from './regions';

export type LngLat = [number, number];
/** [west, south, east, north], as MapLibre takes it. */
export type Bounds = [number, number, number, number];

export interface MapFeature<G extends 'LineString' | 'MultiPoint' | 'Point', P = Record<string, unknown>> {
  type: 'Feature';
  id?: string | number;
  geometry: { type: G; coordinates: G extends 'Point' ? LngLat : LngLat[] };
  properties: P;
}

interface Position { lat: number; lon: number }

/** A position as GeoJSON has it. */
export const lngLat = (p: Position): LngLat => [p.lon, p.lat];

const withId = (id?: string | number) => (id === undefined ? {} : { id });

export function lineFeature<P>(points: readonly Position[], properties: P, id?: string | number): MapFeature<'LineString', P> {
  return { type: 'Feature', ...withId(id), geometry: { type: 'LineString', coordinates: points.map(lngLat) }, properties };
}

export function pointFeature<P>(p: Position, properties: P, id?: string | number): MapFeature<'Point', P> {
  return { type: 'Feature', ...withId(id), geometry: { type: 'Point', coordinates: lngLat(p) }, properties };
}

/** The bounds of coords; null when there are none. A loop: a long track's spread passes Hermes' argument limit. */
export function lngLatBounds(coords: readonly LngLat[]): Bounds | null {
  if (!coords.length) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of coords) {
    w = Math.min(w, lon); e = Math.max(e, lon);
    s = Math.min(s, lat); n = Math.max(n, lat);
  }
  return [w, s, e, n];
}

/** map_default_zoom is on the 256 px tile scale: MapLibre's zoom (512 px tiles) plus one. */
export const zoomFromStored = (stored: number): number => stored - 1;
/** A map's zoom as map_default_zoom, to a tenth. */
export const zoomToStored = (zoom: number): number => Math.round((zoom + 1) * 10) / 10;

/** A map view: its center and the map's zoom (zoomFromStored of map_default_zoom). */
export interface MapView {
  center: LngLat;
  zoom: number;
}

/** The instance's default view. */
export function defaultMapView(view: { lat: number; lng: number; zoom: number }): MapView {
  return { center: [view.lng, view.lat], zoom: zoomFromStored(view.zoom) };
}

/** One flight's track: its line (none with under two points), and a dot at its start and (with an end color) its end. */
export function flightTrackFeatures(
  points: readonly Position[],
  colors: { track: string; start: string; end?: string | null },
  id?: string | number,
): { lines: MapFeature<'LineString', { color: string }>[]; dots: MapFeature<'Point', { color: string }>[] } {
  return {
    lines: points.length >= 2 ? [lineFeature(points, { color: colors.track }, id)] : [],
    dots: [
      ...(points.length ? [pointFeature(points[0], { color: colors.start }, 'start')] : []),
      ...(points.length && colors.end ? [pointFeature(points[points.length - 1], { color: colors.end }, 'end')] : []),
    ],
  };
}

type DayFlight = { id: number; tracker_id: number | null; points?: readonly Position[] | null };

/** A day's flight as drawn: its number, its tracker's color, and whether it has an end to number yet. */
export interface DayTrack<F extends DayFlight> {
  flight: F;
  n: number;
  color: string;
  inProgress: boolean;
}

/**
 * A day's flights (in chronological order) drawn at once: each track in its tracker's color
 * with a dot at its start, and the flights drawn with their numbers (dayFlightNumbers), for the
 * end markers. trackerIds: every tracker with a track that day. The trackers in hidden (null:
 * manual flights) aren't drawn, but their flights keep their numbers.
 */
export function dayTrackFeatures<F extends DayFlight>(
  flights: readonly F[],
  { colorFor, inProgress, hidden = [] }: {
    colorFor: (trackerId: number | null) => string;
    inProgress: (f: F) => boolean;
    hidden?: readonly (number | null)[];
  },
): {
  lines: MapFeature<'LineString', { color: string }>[];
  starts: MapFeature<'Point', { color: string }>[];
  drawn: DayTrack<F>[];
  trackerIds: (number | null)[];
} {
  const numbers = dayFlightNumbers(flights);
  const lines: MapFeature<'LineString', { color: string }>[] = [];
  const starts: MapFeature<'Point', { color: string }>[] = [];
  const drawn: DayTrack<F>[] = [];
  const trackerIds = new Set<number | null>();
  flights.forEach((flight, i) => {
    const n = numbers[i];
    if (n == null || !flight.points?.length) return;
    trackerIds.add(flight.tracker_id);
    if (hidden.includes(flight.tracker_id)) return;
    const color = colorFor(flight.tracker_id);
    const track = flightTrackFeatures(flight.points, { track: color, start: color }, flight.id);
    lines.push(...track.lines);
    starts.push({ ...track.dots[0], id: 'start-' + flight.id });
    drawn.push({ flight, n, color, inProgress: inProgress(flight) });
  });
  return { lines, starts, drawn, trackerIds: [...trackerIds] };
}

/** A ground trail: its dotted line (`trail`) and its pilot's hollow dot (`pilot`). */
export function groundTrailFeatures(
  trail: GroundTrail,
  color: string,
  trackerId: number | string,
): { line: MapFeature<'LineString', { color: string; trail: true }>; pilot: MapFeature<'Point', { color: string; pilot: true }> } {
  return {
    line: lineFeature(trail.line, { color, trail: true as const }, 'trail-' + trackerId),
    pilot: pointFeature(trail.pilot, { color, pilot: true as const }, 'pilot-' + trackerId),
  };
}

/** The endpoint heat's points (endpointHeatPoints), each with its `weight`, for endpointHeatLayer. */
export function endpointHeatFeatures(
  regions: Regions, flights: AccountingFlight[], mode: EndpointWeighting,
): MapFeature<'Point', { weight: number }>[] {
  return endpointHeatPoints(regions, flights, mode).map(([lat, lon, weight]) => pointFeature({ lat, lon }, { weight }));
}

/**
 * The route density's points (interpolateRoutePoints) for routeHeatLayer, or null when there
 * are none. One MultiPoint, not a Feature per point: a few hundred flights interpolate to
 * hundreds of thousands of points, and MapLibre copies each Feature to its worker.
 */
export function routeHeatFeature(flights: Parameters<typeof interpolateRoutePoints>[0]): MapFeature<'MultiPoint', { weight: 1 }> | null {
  const points = interpolateRoutePoints(flights);
  if (!points.length) return null;
  return { type: 'Feature', properties: { weight: 1 }, geometry: { type: 'MultiPoint', coordinates: points.map(([lat, lon]) => [lon, lat]) } };
}

/** Every flight's track in color, for flightLinesLayer; manual flights have none. */
export function flightLineFeatures(flights: { points?: readonly Position[] | null }[], color: string): MapFeature<'LineString', { color: string }>[] {
  return flights.filter((f) => (f.points ?? []).length > 1).map((f) => lineFeature(f.points!, { color }));
}

type RegionPolygon = { type: 'Polygon'; coordinates: LngLat[][] } | { type: 'MultiPolygon'; coordinates: LngLat[][][] };

/** A region's outline (regionBoundFeatures). */
export interface RegionBoundFeature {
  type: 'Feature';
  geometry: RegionPolygon;
  properties: { color: string; name: string; idx: number };
}

/**
 * The regions' polygons (a feature of another type is left out) in color, for regionFillLayer
 * and regionOutlineLayer, each with its display `name` and its `idx` among them.
 */
export function regionBoundFeatures(regions: Regions, color: string): RegionBoundFeature[] {
  return (regions?.features ?? [])
    .filter((f) => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon')
    .map((f, idx) => ({
      // RegionFeature types its coordinates as a Polygon's; the type checked above says which.
      type: 'Feature', geometry: f.geometry as unknown as RegionPolygon,
      properties: { color, name: regionDisplayName(f.properties.Name), idx },
    }));
}
