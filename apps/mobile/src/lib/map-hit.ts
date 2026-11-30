/**
 * What a tap on a map editor's map is near (Settings' named points and regions): screen
 * distances at the map's zoom, from core's mercatorPixel. The map's bearing turns the plane
 * but keeps them; across the antimeridian (the Aleutians), they go the short way round.
 */
import { mercatorPixel } from '@wingbeat/core/live';

/** How near a tap must be to a dot (screen points), for a fingertip. */
export const TAP_REACH = 22;

/** The screen distance between a tap at [lon, lat] and a place, at the zoom. */
export function screenDistance([lon, lat]: [number, number], place: { lat: number; lon: number }, zoom: number): number {
  const world = mercatorPixel(0, 180, zoom).x;
  const tap = mercatorPixel(lat, lon, zoom);
  const pt = mercatorPixel(place.lat, place.lon, zoom);
  const dx = Math.abs(pt.x - tap.x);
  return Math.hypot(Math.min(dx, world - dx), pt.y - tap.y);
}

/** The index of the place nearest a tap, within TAP_REACH, or -1. */
export function nearestIndex(places: { lat: number; lon: number }[], lngLat: [number, number], zoom: number): number {
  let best = -1;
  let bestDistance = TAP_REACH;
  places.forEach((p, i) => {
    const d = screenDistance(lngLat, p, zoom);
    // Inclusive of TAP_REACH, and the first of equally near ones (as core's nearestPoint).
    if (best === -1 ? d <= TAP_REACH : d < bestDistance) { best = i; bestDistance = d; }
  });
  return best;
}
