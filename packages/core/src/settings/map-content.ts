/**
 * Settings > Map content: the basemaps' and overlays' rows, forms and Look up details, what the
 * regions are (the editor's model and wording are region-editor.ts), and the named points' rows
 * and form.
 */
import { plural } from '../format';
import { validPmtilesUrl, validTileTemplate } from '../basemaps';
import { NAMED_POINT_DEFAULT_KM } from '../regions';
import { ApiHttpError } from '../api/client';
import type { BasemapOrderRequest, BasemapRequest } from '../api/basemaps-requests';
import type { OverlayRequest } from '../api/overlays-requests';
import type { TileMetadataResponse } from '../api/overlays';
import type { NamedPointsResponse } from '../api/named-points';
import type { NamedPointCreateRequest, NamedPointUpdateRequest } from '../api/named-points-requests';

// ── The basemaps and tile overlays ──

export type BasemapKind = 'raster' | 'vector';

/** A basemap's kinds, as the add form offers them. */
export const BASEMAP_KIND_CHOICES: { value: BasemapKind; label: string }[] = [
  { value: 'raster', label: 'Raster tiles' },
  { value: 'vector', label: 'Vector (PMTiles)' },
];

/** A basemap's kind under its label. */
export const basemapKindName = (b: { kind: BasemapKind }): string => (b.kind === 'vector' ? 'Vector' : 'Raster');

/** What a basemap's URL field is called. */
export const basemapUrlLabel = (kind: BasemapKind): string => (kind === 'vector' ? 'PMTiles URL' : 'Tile URL');

/** A basemap's or overlay's URL example, as its field's placeholder (an overlay's is a raster one). */
export const tileUrlPlaceholder = (kind: BasemapKind): string =>
  kind === 'vector' ? 'https://example.com/alaska.pmtiles' : 'https://example.com/{z}/{x}/{y}.png';

/** The URL field's name and example, as the web's unlabeled add forms' placeholder. */
export const tileUrlHint = (kind: BasemapKind): string => basemapUrlLabel(kind) + ', e.g. ' + tileUrlPlaceholder(kind);

/** What the basemaps are, above their list. */
export const BASEMAPS_ABOUT = 'The base layers in the map’s style switcher. Hidden basemaps stay configured. A vector basemap ' +
  'is a Protomaps basemap PMTiles archive, with Protomaps’ basemaps-assets (fonts and sprites) copied to basemaps-assets/ beside it.';

/** What the overlays are, above their list. */
export const OVERLAYS_ABOUT = 'Extra tile layers (e.g. a sectional chart or custom imagery) shown on top of the basemap. Listed for ' +
  'everyone in the map’s overlay legend; each has a default on/off state a viewer can override there.';

/** The range of a basemap's or overlay's max native zoom (the zoom its tiles stop at, scaled beyond). */
export const MAX_NATIVE_ZOOM_RANGE = [1, 22] as const;

/** A basemap's or overlay's form fields as typed (max zoom blank: none). */
export interface TileLayerFields { label: string; url: string; attribution: string; maxZoom: string }

/** The form's fields for a basemap or overlay as listed, or blank for a new one. */
export const tileLayerFields = (row?: { label: string; url: string; attribution: string | null; max_zoom: number | null }): TileLayerFields => ({
  label: row?.label ?? '',
  url: row?.url ?? '',
  attribution: row?.attribution ?? '',
  maxZoom: row?.max_zoom != null ? String(row.max_zoom) : '',
});

type TileLayerBody = { label: string; url: string; attribution: string | null; max_zoom: number | null };

/** The fields' shared body, or why it can't be sent (the URL checked as the server checks it). */
function tileLayerBody(kind: BasemapKind, f: TileLayerFields): TileLayerBody | string {
  const label = f.label.trim();
  const url = f.url.trim();
  if (!label) return 'Enter a label.';
  if (!url) return 'Enter the ' + (kind === 'vector' ? 'PMTiles' : 'tile') + ' URL.';
  if (kind === 'vector' ? !validPmtilesUrl(url) : !validTileTemplate(url)) {
    return kind === 'vector'
      ? 'The PMTiles URL must be an https address of a .pmtiles archive.'
      : 'The tile URL must include {z}, {x} and {y}. Look up details can find it from a TileJSON or ArcGIS address.';
  }
  const zoom = f.maxZoom.trim();
  const [min, max] = MAX_NATIVE_ZOOM_RANGE;
  const maxZoom = /^\d+$/.test(zoom) ? Number(zoom) : NaN;
  if (zoom && !(maxZoom >= min && maxZoom <= max)) return 'The max native zoom must be a whole number from ' + min + ' to ' + max + '.';
  return { label, url, attribution: f.attribution.trim() || null, max_zoom: zoom ? maxZoom : null };
}

/** The basemap form's POST /api/basemaps body (`adding`, with its kind) or PUT body, or why it can't be sent. */
export function basemapRequest(kind: BasemapKind, f: TileLayerFields, adding: boolean): BasemapRequest | string {
  const body = tileLayerBody(kind, f);
  return typeof body === 'string' || !adding ? body : { ...body, kind };
}

/** The PUT /api/basemaps/order body that moves basemap i up (delta -1) or down (1), or null past either end. */
export function basemapMoveRequest(basemaps: { id: number }[], i: number, delta: -1 | 1): BasemapOrderRequest | null {
  const j = i + delta;
  if (i < 0 || i >= basemaps.length || j < 0 || j >= basemaps.length) return null;
  const ids = basemaps.map((b) => b.id);
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return { ids };
}

/** The question before deleting a basemap or an overlay. */
export const tileLayerDeleteQuestion = (layer: { label: string }): string =>
  'Delete “' + layer.label + '”? This removes it from every viewer’s map.';

/** Under an overlay's label: whether it starts on, and how many basemaps say otherwise. */
export function overlayDetail(ov: { default_enabled: number | boolean; default_enabled_by_basemap: Record<string, boolean> | null }): string {
  const overrides = ov.default_enabled_by_basemap ? Object.keys(ov.default_enabled_by_basemap).length : 0;
  return (ov.default_enabled ? 'On by default' : 'Off by default') +
    (overrides > 0 ? ' · ' + plural(overrides, 'basemap override', 'basemap overrides') : '');
}

/** An overlay's start over one basemap: the general default, or on or off there. */
export type OverlayBasemapChoice = 'default' | 'on' | 'off';

export const OVERLAY_BASEMAP_CHOICES: { value: OverlayBasemapChoice; label: string }[] = [
  { value: 'default', label: 'Default' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];

/** An overlay's choice for basemap `key` (a basemap's key is the id the maps look overlay defaults up by). */
export function overlayBasemapChoice(byBasemap: Record<string, boolean> | null | undefined, key: string): OverlayBasemapChoice {
  if (!byBasemap || !Object.prototype.hasOwnProperty.call(byBasemap, key)) return 'default';
  return byBasemap[key] ? 'on' : 'off';
}

/**
 * The overlay's default_enabled_by_basemap after the form's choices (by basemap key), or null
 * with none left. A basemap the form had no choice for keeps its entry.
 */
export function overlayBasemapDefaults(
  existing: Record<string, boolean> | null | undefined,
  choices: Record<string, OverlayBasemapChoice>,
): Record<string, boolean> | null {
  const result: Record<string, boolean> = { ...existing };
  for (const [key, choice] of Object.entries(choices)) {
    if (choice === 'default') delete result[key];
    else result[key] = choice === 'on';
  }
  return Object.keys(result).length ? result : null;
}

/** The overlay form's POST /api/overlays or PUT /api/overlays/:id body, or why it can't be sent. */
export function overlayRequest(
  f: TileLayerFields,
  defaultEnabled: boolean,
  byBasemap: Record<string, boolean> | null,
): OverlayRequest | string {
  const body = tileLayerBody('raster', f);
  return typeof body === 'string' ? body : { ...body, default_enabled: defaultEnabled, default_enabled_by_basemap: byBasemap };
}

/** Look up details' status line without a URL to look up. */
export const TILE_LOOKUP_NO_URL = 'Enter the tile URL first.';

/** Look up details' status line while it runs. */
export const TILE_LOOKUP_BUSY = 'Looking up the tile server…';

/**
 * The form after GET /api/tile-metadata's answer, and the status line saying what it filled
 * in. Only empty fields are filled, never something already typed; the URL is replaced only
 * when it isn't a tile template yet (a pasted TileJSON or ArcGIS MapServer address).
 */
export function tileLookupResult(f: TileLayerFields, meta: TileMetadataResponse['metadata']): { fields: TileLayerFields; status: string } {
  if (!meta) return { fields: f, status: 'This tile server doesn’t publish any details. Fill them in by hand.' };
  const fields = { ...f };
  const filled: string[] = [];
  if (meta.url && !/\{z\}/i.test(f.url)) { fields.url = meta.url; filled.push('tile URL'); }
  const fill = (key: 'label' | 'attribution' | 'maxZoom', value: string | number | undefined, name: string) => {
    if (value === undefined || value === '' || fields[key].trim()) return;
    fields[key] = String(value);
    filled.push(name);
  };
  fill('label', meta.label, 'label');
  fill('attribution', meta.attribution, 'attribution');
  fill('maxZoom', meta.maxZoom, 'max zoom');
  const from = meta.source === 'arcgis' ? 'ArcGIS service info' : 'TileJSON';
  return {
    fields,
    status: filled.length
      ? 'Filled in ' + filled.join(', ') + ' from the server’s ' + from + '. Check them before saving.'
      : 'Found the server’s ' + from + ', but every field it covers is already filled in.',
  };
}

/** Look up details' status line when the request failed: refused (it says why), or never answered. */
export const tileLookupError = (err: unknown): string =>
  err instanceof ApiHttpError ? 'Lookup failed: ' + err.message + '.' : 'Couldn’t reach the server.';

// ── Regions (the editor's model and wording are region-editor.ts) ──

/** What the regions are, above their list. */
export const REGIONS_ABOUT = 'Areas that analytics adds up flight time and stops by. End a region’s name with “(Base)”, as in ' +
  '“Kodiak (Base)”, to make it a home base: analytics leaves out time spent flying to and from it, and lists its stops separately.';

// ── Named points ──

/** What the named points are, above their list. */
export const NAMED_POINTS_ABOUT = 'Named places (airstrips, lodges) that name flights’ takeoffs and landings: a flight that starts or ' +
  'ends within a point’s radius takes its name. A point’s radius defaults to ' + NAMED_POINT_DEFAULT_KM + ' km.';

/** One named point, from GET /api/named-points. */
export interface NamedPoint { id: number; name: string; maxKm: number | null; lat: number; lon: number }

/** GET /api/named-points' features as points, by name. */
export const namedPointsList = (geojson: NamedPointsResponse): NamedPoint[] =>
  geojson.features
    .map(({ properties: { id, name, maxKm }, geometry: { coordinates: [lon, lat] } }) => ({ id, name, maxKm, lat, lon }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** How many named points there are ("3 named points"). */
export const namedPointsCount = (n: number): string => plural(n, 'named point', 'named points');

/** Under a named point's name: its radius. */
export const namedPointDetail = (p: { maxKm: number | null }): string =>
  p.maxKm != null ? 'Within ' + p.maxKm + ' km' : 'Within ' + NAMED_POINT_DEFAULT_KM + ' km (the default)';

/** A named point's form fields as typed (radius blank: the default). */
export interface NamedPointFields { name: string; radius: string }

/** The form's fields for a named point, or blank for a new one. */
export const namedPointFields = (p?: { name: string; maxKm: number | null }): NamedPointFields => ({
  name: p?.name ?? '',
  radius: p?.maxKm != null ? String(p.maxKm) : '',
});

/** The form's PUT /api/named-points/:id body, or why it can't be sent. */
export function namedPointRequest(f: NamedPointFields): (NamedPointUpdateRequest & { name: string }) | string {
  const name = f.name.trim();
  if (!name) return 'Enter a name.';
  const radius = f.radius.trim();
  const km = radius ? Number(radius) : null;
  if (km !== null && !(Number.isFinite(km) && km > 0)) return 'The radius must be a number of km above 0, or blank for the default.';
  return { name, max_km: km };
}

/** The form's POST /api/named-points body for a point at lat, lon, or why it can't be sent. */
export function namedPointCreateRequest(f: NamedPointFields, lat: number, lon: number): NamedPointCreateRequest | string {
  const body = namedPointRequest(f);
  return typeof body === 'string' ? body : { ...body, lat, lon };
}

/** The question before deleting a named point. */
export const namedPointDeleteQuestion = (p: { name: string }): string => 'Delete “' + p.name + '”?';
