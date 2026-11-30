/**
 * What a tap on a map editor's map is near (Settings' named points and regions): screen
 * distances at the map's zoom, from core's mercatorPixel. The map's bearing turns the plane
 * but keeps them; across the antimeridian (the Aleutians), they go the short way round.
 */
import { mercatorPixel, nearestWithin } from '@wingbeat/core/live';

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
export const nearestIndex = (places: { lat: number; lon: number }[], lngLat: [number, number], zoom: number): number =>
  nearestWithin(places, (p) => screenDistance(lngLat, p, zoom), TAP_REACH);
