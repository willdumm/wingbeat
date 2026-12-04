/**
 * Settings > General: the instance's name, timezone and default map view. Its fields' checks and
 * request body, its timezones, the warning before a timezone change moves the duty log's records
 * (docs/mobile-app-plan.md, "Times and the operator's timezone"), and Set from map.
 */
import { plural } from '../format';
import { defaultMapView, zoomFromStored, zoomToStored, type MapView } from '../map-features';
import { APP_NAME_MAX_LENGTH, SETTING_NUMBER_RANGES } from '../api/settings-requests';
import { BEACON_ID_MAX, BEACON_UUID_RE, parseBeaconId } from '../api/presence-requests';

/** The General page's fields as typed (the coordinates and zoom as their inputs' text). */
export interface GeneralFields {
  name: string;
  timezone: string;
  lat: string;
  lng: string;
  zoom: string;
}

/** The General page's PATCH /api/settings body (a type, so it's a SettingsRequest too). */
export type GeneralSettingsRequest = {
  app_name: string;
  timezone: string;
  map_default_lat: number;
  map_default_lng: number;
  map_default_zoom: number;
};

const GENERAL_NUMBERS = [
  ['lat', 'map_default_lat', 'The latitude'],
  ['lng', 'map_default_lng', 'The longitude'],
  ['zoom', 'map_default_zoom', 'The zoom'],
] as const;

/**
 * A number field's value, or NaN for a blank one (which Number() reads as 0). A decimal comma
 * (a phone's keyboard in a comma locale) reads as a point.
 */
const fieldNumber = (input: string): number => (input.trim() === '' ? NaN : Number(input.replace(',', '.')));

/** Why the General page's fields can't be saved, and the field that's why. */
export interface GeneralSettingsProblem {
  field: keyof GeneralFields;
  message: string;
}

/**
 * Why the General page's fields can't be saved, as the server would refuse them (src/index.ts,
 * validateSetting), or null when they can. The first problem, in the page's order.
 */
export function generalSettingsProblem(f: GeneralFields): GeneralSettingsProblem | null {
  const name = f.name.trim();
  if (!name) return { field: 'name', message: 'Enter a name.' };
  if (name.length > APP_NAME_MAX_LENGTH) return { field: 'name', message: 'The name can be at most ' + APP_NAME_MAX_LENGTH + ' characters.' };
  if (!f.timezone) return { field: 'timezone', message: 'Choose a timezone.' };
  for (const [field, key, label] of GENERAL_NUMBERS) {
    const n = fieldNumber(f[field]);
    const [min, max] = SETTING_NUMBER_RANGES[key];
    if (!Number.isFinite(n) || n < min || n > max) return { field, message: label + ' must be a number from ' + min + ' to ' + max + '.' };
  }
  return null;
}

// ── Set from map: a map to pan and zoom to the default view, which fills the fields ──

/** What Set from map's map says. */
export const MAP_VIEW_PICKER_ABOUT = 'Pan and zoom to the view everyone should see when they open the map.';
/** What General says once Set from map has filled its fields. */
export const MAP_VIEW_PICKED = 'Map view filled in. Save to apply.';

/** Set from map's zoom limits (the map's zoom): the zoom field's range. */
export const MAP_VIEW_PICKER_ZOOM: readonly [number, number] = [
  zoomFromStored(SETTING_NUMBER_RANGES.map_default_zoom[0]),
  zoomFromStored(SETTING_NUMBER_RANGES.map_default_zoom[1]),
];

/**
 * Where Set from map's map starts: the General fields' view, each part from the saved view where
 * its field isn't a number, and the zoom within the map's limits (MAP_VIEW_PICKER_ZOOM).
 */
export function mapViewPickerStart(f: Pick<GeneralFields, 'lat' | 'lng' | 'zoom'>, saved: { lat: number; lng: number; zoom: number }): MapView {
  const view = defaultMapView(saved);
  const [lat, lng, zoom] = [fieldNumber(f.lat), fieldNumber(f.lng), fieldNumber(f.zoom)];
  if (Number.isFinite(lat) && Number.isFinite(lng)) view.center = [lng, lat];
  if (Number.isFinite(zoom)) view.zoom = zoomFromStored(zoom);
  const [min, max] = MAP_VIEW_PICKER_ZOOM;
  view.zoom = Math.min(max, Math.max(min, view.zoom));
  return view;
}

/** The General fields for a map view: the center to 5 places, the zoom as stored. */
export function mapViewFields(view: MapView): Pick<GeneralFields, 'lat' | 'lng' | 'zoom'> {
  return { lat: view.center[1].toFixed(5), lng: view.center[0].toFixed(5), zoom: String(zoomToStored(view.zoom)) };
}

/** Set from map's line under the map: "61.2181, -149.9003 · zoom 10.5". */
export function mapViewReadout(view: MapView): string {
  return view.center[1].toFixed(4) + ', ' + view.center[0].toFixed(4) + ' · zoom ' + zoomToStored(view.zoom);
}

/**
 * The General page's timezones: the runtime's IANA list (Intl.supportedValuesOf, which leaves
 * out UTC, the instance's first timezone), with UTC, and the current one when the list doesn't
 * have it (an alias, say), sorted.
 */
export function timezoneChoices(supported: readonly string[], current: string): string[] {
  const zones = new Set(supported);
  zones.add('UTC');
  if (current) zones.add(current);
  return [...zones].sort();
}

/** The General page's Save body, or null when generalSettingsProblem has a reason not to send it. */
export function generalSettingsRequest(f: GeneralFields): GeneralSettingsRequest | null {
  if (generalSettingsProblem(f)) return null;
  return {
    app_name: f.name.trim(),
    timezone: f.timezone,
    map_default_lat: fieldNumber(f.lat),
    map_default_lng: fieldNumber(f.lng),
    map_default_zoom: fieldNumber(f.zoom),
  };
}

/** The duty records a timezone change would move (GET /api/settings/duty-records). */
export interface DutyRecordCounts {
  duty_days: number;
  default_duties: number;
}

/**
 * What Settings > General asks before saving the timezone `to` in place of `from`, or null when
 * there's nothing to warn about (the same zone, or no duty records). Duty days and default
 * duties are stored as dates and wall-clock times in the operator's timezone, so a change
 * re-reads them in the new one.
 */
export function timezoneChangeWarning(from: string, to: string, counts: DutyRecordCounts): string | null {
  if (from === to) return null;
  const parts: string[] = [];
  if (counts.duty_days) parts.push(plural(counts.duty_days, 'duty day', 'duty days'));
  if (counts.default_duties) parts.push(plural(counts.default_duties, 'default duty entry', 'default duty entries'));
  if (!parts.length) return null;
  return 'The duty log has ' + parts.join(' and ') + ', stored as dates and times in ' + from + '. ' +
    'After the change they’re read in ' + to + ': a duty start of 08:00 stays 08:00, now in ' + to +
    ', and flights near midnight can move to a different day, which changes that day’s flight time and rest. ' +
    'Change the timezone to ' + to + ' anyway?';
}

/**
 * Settings > General's beacon fields (passive matching; docs/mobile-app-plan.md, Decision 5):
 * the fleet's iBeacon UUID and major, as typed. Answers their PATCH /api/settings body (blank
 * fields clear them), or the message to show.
 */
export function beaconSettingsRequest(f: { uuid: string; major: string }): { beacon_uuid: string; beacon_major: string } | string {
  const uuid = f.uuid.trim().toLowerCase();
  const major = f.major.trim();
  if (uuid && !BEACON_UUID_RE.test(uuid)) return 'The beacon UUID is 32 hex digits in groups of 8-4-4-4-12.';
  const n = major ? parseBeaconId(major) : null;
  if (major && n === null) return `The beacon major is a whole number from 0 to ${BEACON_ID_MAX}.`;
  return { beacon_uuid: uuid, beacon_major: n === null ? '' : String(n) };
}
