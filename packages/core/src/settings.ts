/**
 * The settings page's logic: the tracker history import's month windows and default start
 * date, in operator days; the General page's timezones, its request body, and the warning
 * before its timezone change moves the duty log's records (docs/mobile-app-plan.md, "Times
 * and the operator's timezone"); the Account page's device and email rows and request bodies;
 * the Pilots page's rows and name; and the Aircraft page's rows, its add form and an aircraft's
 * name (its meters are maintenance.ts's); and the Trackers page's rows, its forms' request
 * bodies, what follows an edit, and the history import's run and status lines; and the Users
 * page's rows, a user's pilot choices, and the invite form's body; and the Notifications page's
 * signal-gap and Pushover bodies, and its targets' rows and add form; and the Map Content
 * page's basemap and overlay rows, forms and Look up details, and its named points' rows and
 * form; and the Get Started checklist's steps; and General's Set from map. The modal itself,
 * and its requests (api/settings.ts, api/trackers.ts, …), stay with the page.
 */
import {
  dutyDatedRemoveQuestion, dutyDatedReplaceQuestion, dutyDefaultOn, dutyMethodOn,
  type DefaultDuty, type DutyMethod, type DutyMethodEntry,
} from './duty';
import { fmtTzDate, fmtTzDateTime, tzAddMonths, tzDateKey, tzShortMonthLabel, unixToTzDateStr } from './time';
import type { SessionRenameRequest } from './api/me-requests';
import { defaultMapView, zoomFromStored, zoomToStored, type MapView } from './map-features';
import { APP_NAME_MAX_LENGTH, SETTING_NUMBER_RANGES } from './api/settings-requests';
import type { EmailAddRequest, InviteRequest } from './api/users-requests';
import type { DutyMethodRequest } from './api/duty-requests';
import type { PilotCreateRequest } from './api/pilots-requests';
import type { AircraftCreateRequest } from './api/aircraft-requests';
import type { ApplyAssignmentRequest, TestFeedRequest, TrackerCreateRequest, TrackerUpdateRequest } from './api/trackers-requests';
import type { TestFeedResponse } from './api/trackers';
import type { WebhookCreateRequest, WebhookUpdateRequest } from './api/webhooks-requests';
import type { Webhook } from './api/webhooks';
import type { Me } from './api/bootstrap';
import type { TrackerPushEvent } from './api/push-requests';
import type { BasemapOrderRequest, BasemapRequest } from './api/basemaps-requests';
import type { OverlayRequest } from './api/overlays-requests';
import type { TileMetadataResponse } from './api/overlays';
import type { NamedPointsResponse } from './api/named-points';
import type { NamedPointCreateRequest, NamedPointUpdateRequest } from './api/named-points-requests';
import { validPmtilesUrl, validTileTemplate } from './basemaps';
import { plural } from './format';
import { NAMED_POINT_DEFAULT_KM } from './regions';
import { ApiHttpError } from './api/client';

/** One import request: d1 to d2 (YYYY-MM-DD; d2 null: to now), labeled with d1's month ("Oct 2026"). */
export interface ImportWindow {
  d1: string;
  d2: string | null;
  label: string;
}

/**
 * The windows that import a tracker's history from the date key from to today (the
 * operator's): from to the first of the next month, then a month at a time, the last one
 * open-ended. Oldest first, since the feed returns everything after d1 when it isn't
 * bounded. Empty when from is after today.
 */
export function importWindows(tz: string, now: number, from: string): ImportWindow[] {
  const today = unixToTzDateStr(tz, now);
  const windows: ImportWindow[] = [];
  let start = from;
  while (start <= today) {
    const y = +start.slice(0, 4), m = +start.slice(5, 7);
    const [ny, nm] = tzAddMonths(y, m, 1);
    const next = tzDateKey(ny, nm, 1);
    windows.push({ d1: start, d2: next <= today ? next : null, label: tzShortMonthLabel(y, m) });
    start = next;
  }
  return windows;
}

/** The import form's default start: a year before today (Feb 29 → Mar 1). */
export function importDefaultFrom(tz: string, now: number): string {
  const [y, m, d] = unixToTzDateStr(tz, now).split('-').map(Number);
  return new Date(Date.UTC(y - 1, m - 1, d)).toISOString().slice(0, 10);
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

// ── The Settings groups ──

/** Who each group's pages' changes reach: the web sidebar's captions, the app's section footers. */
export const SETTINGS_SCOPE_CAPTIONS = {
  browser: 'Saved on this device only',
  account: 'Follows you to every device',
  instance: 'Shared by everyone here; admins make changes',
} as const;

// ── General: the instance's name, timezone and default map view ──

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

// ── General's Set from map: a map to pan and zoom to the default view, which fills the fields ──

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

// ── Account: the user's devices and email addresses ──

/** A device's name in its row, and in the sign-out confirmation. */
export const deviceLabel = (session: { device_name: string | null }): string => session.device_name ?? 'Unnamed device';

/** Under a device's name: when it was last used (its session's last_seen_at). */
export const deviceDetail = (tz: string, session: { last_seen_at: number }): string =>
  'Last seen ' + fmtTzDate(tz, session.last_seen_at);

/** What deleting an account leaves behind, after what it signs out. */
export const DELETE_ACCOUNT_KEEPS = 'Flights, duty days and edit history stay with the operator.';

/** Over a device link (POST /api/me/device-link), which signs another device in for 15 minutes. */
export const DEVICE_LINK_TITLE = 'Sign-in link — valid for 15 minutes';

/** The rename's PATCH body: the name trimmed, where an empty one clears it. */
export const deviceRenameRequest = (name: string): SessionRenameRequest => ({ device_name: name.trim() });

/** Under an address sent a link that hasn't been opened yet. */
export const pendingEmailDetail = (tz: string, pending: { expires_at: number }): string =>
  'Verification link sent · Expires ' + fmtTzDate(tz, pending.expires_at);

/** The POST body that sends an address its link, or null for a blank field (nothing to send). */
export function emailAddRequest(input: string): EmailAddRequest | null {
  const email = input.trim();
  return email ? { email } : null;
}

// ── Pilots ──

/** Under a pilot's name: the default duty in force today; its dated list is edited from the duty log. */
export function pilotDetail(tz: string, now: number, pilot: { default_duties: DefaultDuty[] }): string {
  const def = dutyDefaultOn(pilot.default_duties, unixToTzDateStr(tz, now));
  return def ? 'Default duty ' + def.duty_start + '–' + def.duty_end : '';
}

/** A pilot's name as adding or renaming one sends it, trimmed, or null for a blank field (nothing to send). */
export function pilotNameRequest(input: string): Required<PilotCreateRequest> | null {
  const name = input.trim();
  return name ? { name } : null;
}

// ── Aircraft ──

/** An aircraft as its row, page title and pickers show it: the tail, then its name if it has one ("N123AB – Cub"). */
export const aircraftLabel = (a: { tail_number: string; name: string | null }): string =>
  a.tail_number + (a.name ? ' – ' + a.name : '');

/** An aircraft's name as the add form and its page send it: trimmed, where a blank one is null (no name). */
export const aircraftNameInput = (input: string): string | null => input.trim() || null;

/** The add form's POST body: the tail trimmed and upper-cased, or null for a blank tail (nothing to send). */
export function aircraftAddRequest(tail: string, name: string): Required<AircraftCreateRequest> | null {
  const tail_number = tail.trim().toUpperCase();
  return tail_number ? { tail_number, name: aircraftNameInput(name) } : null;
}

// ── Trackers ──

/** Under a tracker's name: its type, then its aircraft and pilot if it has them ("inreach · N123AB · Sam Lee"). */
export function trackerDetail(
  t: { type: string; assigned_aircraft: string | null; assigned_pilot: number | null },
  pilots: { id: number; name: string }[],
): string {
  const parts = [t.type];
  if (t.assigned_aircraft) parts.push(t.assigned_aircraft);
  const pilot = t.assigned_pilot == null ? undefined : pilots.find((p) => p.id === t.assigned_pilot);
  if (pilot) parts.push(pilot.name);
  return parts.join(' · ');
}

/**
 * What a tracker's Aircraft and Pilot fields offer, besides none: every aircraft, and the
 * active pilots plus the tracker's own (tracker null: the add form's). An empty list means the
 * form has no such field, and its request leaves that assignment out.
 */
export function trackerAssignable<A, P extends { id: number; active: number | boolean }>(
  aircraft: A[],
  pilots: P[],
  tracker: { assigned_pilot: number | null } | null,
): { aircraft: A[]; pilots: P[] } {
  return { aircraft, pilots: pilots.filter((p) => p.active || p.id === tracker?.assigned_pilot) };
}

/**
 * A tracker form's fields. accessCode: the one typed in ('' leaves the stored one alone, or
 * sends none). aircraft and pilot are undefined when the form has no such field (trackerAssignable).
 */
export interface TrackerFields {
  name: string;
  sourceUrl: string;
  accessCode: string;
  aircraft?: string | null;
  pilot?: number | null;
}

/** The edit form's PUT body (every field it shows), or null while the name or the feed URL is blank. */
export function trackerUpdateRequest(f: TrackerFields): (TrackerUpdateRequest & { name: string; source_url: string }) | null {
  const name = f.name.trim(), source_url = f.sourceUrl.trim();
  if (!name || !source_url) return null;
  const body: TrackerUpdateRequest & { name: string; source_url: string } = { name, source_url };
  if (f.accessCode) body.credentials = { password: f.accessCode };
  if (f.aircraft !== undefined) body.assigned_aircraft = f.aircraft;
  if (f.pilot !== undefined) body.assigned_pilot = f.pilot;
  return body;
}

/** The add form's POST body for a tracker of type, or null while the type, the name or the feed URL is blank. */
export function trackerCreateRequest(type: string, f: TrackerFields): TrackerCreateRequest | null {
  const body = trackerUpdateRequest(f);
  const t = type.trim().toLowerCase();
  return body && t ? { ...body, type: t } : null;
}

/**
 * What the add form asks before adding a tracker whose Aircraft or Pilot field is left at none
 * (polling starts right away and stamps positions with the assignment), or null.
 */
export function trackerCreateQuestion(body: TrackerCreateRequest, assignable: { aircraft: unknown[]; pilots: unknown[] }): string | null {
  const missing: string[] = [];
  if (assignable.aircraft.length && !body.assigned_aircraft) missing.push('aircraft');
  if (assignable.pilots.length && body.assigned_pilot == null) missing.push('pilot');
  return missing.length
    ? 'No ' + missing.join(' or ') + ' selected. Flights from this tracker will be saved without one until you assign it. Add anyway?'
    : null;
}

/** Test Feed's POST body: only an access code typed into the form, or null while the feed URL is blank. */
export function testFeedRequest(f: Pick<TrackerFields, 'sourceUrl' | 'accessCode'>): TestFeedRequest | null {
  const source_url = f.sourceUrl.trim();
  if (!source_url) return null;
  return f.accessCode ? { source_url, credentials: { password: f.accessCode } } : { source_url };
}

/**
 * The tracker types, by `type`: the name shown for it, and how to find its feed URL (steps, then
 * a note). InReach is the only one, so it's what a new tracker is.
 */
/** A tracker type: its name, how to find its feed URL (steps, then a note), and whether its feed takes an access code. */
interface TrackerTypeInfo { name: string; urlSteps: readonly string[]; urlNote: string; accessCode: boolean }

export const TRACKER_TYPES = {
  inreach: {
    name: 'InReach',
    urlSteps: [
      'Log in to explore.garmin.com and click MAPSHARE.',
      'Make sure MapShare is toggled on.',
      'Click MapShare Settings to find or set your Access Code (it can be left blank).',
      'Click Feeds → copy the Raw KML Data link. It looks like https://share.garmin.com/Feed/Share/yourname.',
      'Enter this as the MapShare URL, and enter the access code if one is set.',
    ],
    urlNote: 'If you have a professional account or LiveTrack, see the Garmin documentation or contact the site admin.',
    accessCode: true,
  },
} as const satisfies Readonly<Record<string, TrackerTypeInfo>>;
export type TrackerType = keyof typeof TRACKER_TYPES;
export const NEW_TRACKER_TYPE: TrackerType = 'inreach';

/** A tracker's type as the server sends it (any string: a newer server's may be unknown here). */
const trackerTypeInfo = (type: string): TrackerTypeInfo | undefined =>
  Object.prototype.hasOwnProperty.call(TRACKER_TYPES, type) ? TRACKER_TYPES[type as TrackerType] : undefined;

/** A tracker type's name, or the type itself for one this build doesn't know. */
export const trackerTypeName = (type: string): string => trackerTypeInfo(type)?.name ?? type;

/** Whether a tracker type's feed takes an access code (the form's Access Code field). */
export const trackerHasAccessCode = (type: string): boolean => !!trackerTypeInfo(type)?.accessCode;

/** How to find a tracker type's feed URL, as numbered lines of plain text ('' for an unknown type). */
export function trackerUrlHelp(type: string): string {
  const t = trackerTypeInfo(type);
  return t ? [...t.urlSteps.map((s, i) => `${i + 1}. ${s}`), t.urlNote].join('\n') : '';
}

/** Test Feed's status line before it can run. */
export const TEST_FEED_NO_URL = 'Enter the MapShare URL first.';

/** Test Feed's status line while it runs. */
export const TEST_FEED_CHECKING = 'Checking the feed…';

const feedDidntWork = (why: string) =>
  'The feed didn’t work: ' + why + '. Check the URL and, if the MapShare page has one, the password.';

/** Test Feed's status line for the server's answer (a feed that fails is a 200 with ok false). */
export function testFeedResult(tz: string, r: TestFeedResponse): string {
  if (!r.ok) return feedDidntWork(r.error);
  if (r.points === 0 || r.latest == null) return 'The feed works, but it has no positions from the last 30 days.';
  return 'The feed works: ' + plural(r.points, 'position', 'positions') + ' in the last 30 days, latest ' + fmtTzDateTime(tz, r.latest) + '.';
}

/** Test Feed's status line when the request failed: refused (no URL, a private address, …), or never answered. */
export const testFeedError = (err: unknown): string =>
  err instanceof ApiHttpError ? feedDidntWork(err.message) : 'Couldn’t reach the server.';

/**
 * The assignments an edit gives the tracker that it didn't have (a new aircraft or pilot,
 * not a cleared one), whose flights without one Settings offers to give it too.
 */
export function trackerAssignmentsAdded(
  tracker: { assigned_aircraft: string | null; assigned_pilot: number | null },
  body: TrackerUpdateRequest,
): { aircraft: boolean; pilot: boolean } {
  return {
    aircraft: !!body.assigned_aircraft && body.assigned_aircraft !== tracker.assigned_aircraft,
    pilot: body.assigned_pilot != null && body.assigned_pilot !== tracker.assigned_pilot,
  };
}

/** A tracker's name and assignments after an update with body: what the body leaves out is kept. */
export function trackerAfterUpdate(
  tracker: { name: string; assigned_aircraft: string | null; assigned_pilot: number | null },
  body: TrackerUpdateRequest,
): { name: string; assigned_aircraft: string | null; assigned_pilot: number | null } {
  return {
    name: body.name ?? tracker.name,
    assigned_aircraft: body.assigned_aircraft !== undefined ? body.assigned_aircraft : tracker.assigned_aircraft,
    assigned_pilot: body.assigned_pilot !== undefined ? body.assigned_pilot : tracker.assigned_pilot,
  };
}

/**
 * After an edit added an assignment (trackerAssignmentsAdded), what to ask before giving it to
 * the tracker's flights that have none (GET .../unassigned's counts), and the request that
 * does; null when no such flight would change. tracker has its new assignments.
 */
export function applyAssignmentOffer(
  tracker: { name: string; assigned_aircraft: string | null; assigned_pilot: number | null },
  added: { aircraft: boolean; pilot: boolean },
  counts: { without_aircraft: number; without_pilot: number },
  pilots: { id: number; name: string }[],
): { message: string; request: Required<ApplyAssignmentRequest> } | null {
  const aircraft = added.aircraft && counts.without_aircraft > 0;
  const pilot = added.pilot && counts.without_pilot > 0;
  const n = Math.max(aircraft ? counts.without_aircraft : 0, pilot ? counts.without_pilot : 0);
  if (n === 0) return null;
  const parts: string[] = [];
  if (aircraft) parts.push(tracker.assigned_aircraft!);
  if (pilot) parts.push(pilots.find((p) => p.id === tracker.assigned_pilot)?.name ?? 'the pilot');
  return {
    message: plural(n, 'existing flight', 'existing flights') + ' from ' + tracker.name +
      (n === 1 ? ' has' : ' have') + ' no aircraft or pilot. Assign ' + (n === 1 ? 'it' : 'them') +
      ' to ' + parts.join(' / ') + ' too?',
    request: { aircraft, pilot },
  };
}

/** Shown after an edit whose PUT answered credentials_cleared. */
export const TRACKER_CREDENTIALS_CLEARED = 'The feed moved to a different site, so its saved access code was removed. ' +
  'Edit the tracker again and re-enter the access code if it needs one.';

/** The question before deleting a tracker. */
export const trackerDeleteQuestion = (t: { name: string }): string =>
  'Delete ' + t.name + '? Historical data is preserved but the tracker will be hidden.';

// ── Trackers: the history import ──

/** What the import form says it does. */
export const TRACKER_IMPORT_ABOUT = 'Fetches older positions from this tracker’s feed and builds flights from them. ' +
  'Positions already stored are skipped, and no notifications are sent.';

/**
 * The import form's warning when the tracker has no aircraft or pilot for flights it imports
 * (only one the operator has some of), or null.
 */
export function trackerImportWarning(
  tracker: { assigned_aircraft: string | null; assigned_pilot: number | null },
  have: { aircraft: unknown[]; pilots: unknown[] },
): string | null {
  const missing: string[] = [];
  if (have.aircraft.length > 0 && !tracker.assigned_aircraft) missing.push('aircraft');
  if (have.pilots.length > 0 && tracker.assigned_pilot == null) missing.push('pilot');
  if (missing.length === 0) return null;
  return 'This tracker has no ' + missing.join(' or ') + ' assigned, so imported flights will be saved without one. Assign it with Edit first.';
}

/**
 * What an import's run (runTrackerImport) does to the outside, which each client supplies: its
 * requests, the flight cache, the clock, whether its form is still open, and its status line.
 */
export interface TrackerImportSteps {
  /** POST .../import for one window. */
  importWindow: (w: ImportWindow) => Promise<{ inserted: number }>;
  /** Drops the flight cache, so imported flights are downloaded (after an import that added positions). */
  clearCache: () => Promise<void>;
  /** POST .../geocode: labels a dozen flights, and answers how many are left. */
  geocode: () => Promise<{ remaining: number }>;
  wait: (ms: number) => Promise<void>;
  /** True once the form is closed: the run stops (clearing the cache if it added positions), and its status line isn't set again. */
  cancelled: () => boolean;
  status: (text: string) => void;
}

/** The pause between geocode rounds, paced for the public Overpass API. */
export const IMPORT_GEOCODE_PAUSE_MS = 20_000;
/** Geocode rounds in a row without fewer flights left before labeling stops. */
const IMPORT_GEOCODE_MAX_STALLS = 3;

const positions = (n: number) => plural(n, 'position', 'positions');
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Imports a tracker's history in windows (importWindows), then labels its flights' origins and
 * destinations until none are left, the lookup stops making progress, or the run is cancelled,
 * keeping the status line up to date. Resolves with the d1 to run it again from when a window
 * failed (the status line says so), else null. Positions it added clear the flight cache, even
 * when it stops early.
 */
export async function runTrackerImport(windows: ImportWindow[], steps: TrackerImportSteps): Promise<string | null> {
  let total = 0;
  const clearIfAdded = () => (total > 0 ? steps.clearCache().catch(() => {}) : Promise.resolve());
  for (const w of windows) {
    if (steps.cancelled()) { await clearIfAdded(); return null; }
    steps.status('Importing ' + w.label + '… ' + positions(total) + ' so far');
    try {
      total += (await steps.importWindow(w)).inserted ?? 0;
    } catch (err) {
      await clearIfAdded();
      if (steps.cancelled()) return null;
      steps.status('Import stopped at ' + w.label + ': ' + errorText(err) + '. ' + positions(total) + ' imported; run it again from that month to continue.');
      return w.d1;
    }
  }
  await clearIfAdded();
  await drainGeocoding(steps, positions(total) + ' imported. ');
  return null;
}

/** Labels the imported flights (runTrackerImport); summary starts each status line. */
async function drainGeocoding(steps: TrackerImportSteps, summary: string): Promise<void> {
  let last: number | null = null;
  let stalls = 0;
  while (!steps.cancelled()) {
    let remaining: number;
    try {
      remaining = (await steps.geocode()).remaining;
    } catch {
      if (last !== null) break;
      if (!steps.cancelled()) steps.status(summary + 'Couldn’t label the flights. You can run the import again later to retry.');
      return;
    }
    if (steps.cancelled()) return;
    if (remaining === 0) { steps.status(summary + 'All flights are labeled.'); return; }
    stalls = last !== null && remaining >= last ? stalls + 1 : 0;
    last = remaining;
    if (stalls >= IMPORT_GEOCODE_MAX_STALLS) break;
    steps.status(summary + 'Labeling flight origins and destinations: ' + plural(remaining, 'flight', 'flights') + ' left. ' +
      'This is paced for the public place-lookup service, so keep this open; closing it pauses labeling.');
    await steps.wait(IMPORT_GEOCODE_PAUSE_MS);
  }
  if (steps.cancelled() || last === null) return;
  steps.status(summary + plural(last, 'flight is', 'flights are') + ' still unlabeled (the place lookup found nothing nearby or is rate-limited). You can run the import again later to retry.');
}

// ── Duty limits: the operator's §135.267 method, by date ──

/** The methods, as the method form offers them and the list names them. */
export const DUTY_METHOD_CHOICES: { value: DutyMethod; label: string }[] = [
  { value: 'b', label: '(b) Flight time in any 24 hours' },
  { value: 'c', label: '(c) Regularly assigned duty period' },
];

/** A method's name (an unknown one as itself). */
export const dutyMethodName = (method: string): string => DUTY_METHOD_CHOICES.find((c) => c.value === method)?.label ?? method;

/** What the method list is for. */
export const DUTY_LIMITS_ABOUT = 'Which method the pilot duty log checks. A change applies from its date on: past months ' +
  'keep the method that was in force then. To correct a mistake, edit the entry.';

/** The method form's fields: a method and the YYYY-MM-DD it applies from. */
export interface DutyMethodFields { method: DutyMethod; from: string }

/** The method form filled for editing (an entry), or for a new entry from today with today's method. */
export function dutyMethodFields(tz: string, now: number, methods: DutyMethodEntry[], editing: DutyMethodEntry | null): DutyMethodFields {
  if (editing) return { method: editing.method, from: editing.effective_date };
  const today = unixToTzDateStr(tz, now);
  return { method: dutyMethodOn(methods, today), from: today };
}

/**
 * The method form's PUT body, sent as of the list's history id (baseHistoryId), editing's
 * date as replaces (a new date moves it); or why it can't be sent.
 */
export function dutyMethodRequest(f: DutyMethodFields, editing: DutyMethodEntry | null, baseHistoryId: number): DutyMethodRequest | string {
  if (!f.from) return 'Enter the date it applies from.';
  const body: DutyMethodRequest = { effective_date: f.from, method: f.method, base_history_id: baseHistoryId };
  if (editing) body.replaces = editing.effective_date;
  return body;
}

/** The question before a save that replaces another entry with that date, or null. */
export const dutyMethodReplaceQuestion = (methods: DutyMethodEntry[], editing: DutyMethodEntry | null, from: string): string | null =>
  dutyDatedReplaceQuestion(methods, editing, from, (e) => dutyMethodName(e.method));

/** The question before removing an entry; entries newest first (dutyDatedNewestFirst). */
export const dutyMethodRemoveQuestion = (entries: DutyMethodEntry[], entry: DutyMethodEntry): string =>
  dutyDatedRemoveQuestion('duty method', entries, entry, (e) => dutyMethodName(e.method));

// ── Users and invites ──

export type Role = Me['role'];
const roleLabel = (role: Role) => (role === 'admin' ? 'Admin' : 'Viewer');

/** The roles an invite can give, as the invite form offers them. */
export const ROLE_CHOICES: { value: Role; label: string }[] = (['viewer', 'admin'] as const).map((value) => ({ value, label: roleLabel(value) }));

/** A user as the Users page lists them, with what the server says about them. */
interface UserRowFields {
  id: number;
  role: Role;
  is_env_admin: number;
  pilot_id?: number | null;
  device_count: number;
  emails?: { email: string }[];
  pending_emails?: { email: string }[];
}

/** Under a user's name: their role, the shared account's tag, devices, the pilot they are and their addresses. */
export function userDetail(user: UserRowFields, pilots: { id: number; name: string }[]): string {
  const parts = [roleLabel(user.role)];
  if (user.is_env_admin) parts.push('Shared account');
  parts.push(plural(user.device_count, 'device', 'devices'));
  const pilot = user.pilot_id != null ? pilots.find((p) => p.id === user.pilot_id) : null;
  if (pilot) parts.push('Pilot ' + pilot.name);
  for (const e of user.emails ?? []) parts.push(e.email);
  for (const e of user.pending_emails ?? []) parts.push(e.email + ' (not verified)');
  return parts.join(' · ');
}

/** Whether an admin can change a user: not the shared account (an environment admin), which isn't stored as a user. */
export const userEditable = (user: { is_env_admin: number }): boolean => !user.is_env_admin;

/** Whether an admin can delete a user: an editable one other than themselves. */
export const userDeletable = (user: { id: number; is_env_admin: number }, meId: number | undefined): boolean =>
  userEditable(user) && user.id !== meId;

/** The question before deleting a user. */
export const userDeleteQuestion = (user: { name: string }): string =>
  'Remove ' + user.name + '? All their sessions will be deleted.';

/**
 * The pilots a user can be designated (the app's duty log opens on theirs): the shown ones not
 * already another user's (the server refuses a second link), and theirs whatever it is.
 */
export function userPilotChoices<P extends { id: number; active: number | boolean }>(
  user: { id: number; pilot_id?: number | null },
  users: { id: number; pilot_id?: number | null }[],
  pilots: P[],
): P[] {
  const taken = new Set(users.filter((u) => u.id !== user.id && u.pilot_id != null).map((u) => u.pilot_id));
  return pilots.filter((p) => p.id === user.pilot_id || (p.active && !taken.has(p.id)));
}

/** Under an invite's name: the role it gives, where it was emailed, and when it expires. */
export const inviteDetail = (tz: string, invite: { invited_role: Role; email?: string | null; expires_at: number }): string =>
  roleLabel(invite.invited_role) + (invite.email ? ' · Emailed to ' + invite.email : '') + ' · Expires ' + fmtTzDate(tz, invite.expires_at);

/** An invite's link's path, which the page puts on its origin. */
export const invitePath = (invite: { token: string }): string => '/join/' + invite.token;

/**
 * The invite form's POST body, or null for a blank name (nothing to send). The email is sent
 * only when the instance sends email and one is entered.
 */
export function inviteRequest(f: { name: string; role: Role; email: string }, sendsEmail: boolean): (InviteRequest & { name: string; role: Role }) | null {
  const name = f.name.trim();
  if (!name) return null;
  const email = sendsEmail ? f.email.trim() : '';
  return email ? { name, role: f.role, email } : { name, role: f.role };
}

/** Over an invite's link: where a new one was emailed, or whom it's for (an open invite's: `{ name: invited_name }`, false). */
export const inviteLinkTitle = (body: { name: string; email?: string | null }, emailed: boolean | undefined): string =>
  emailed ? 'Invite emailed to ' + body.email + '. Its link, to share another way:' : 'Invite link for ' + body.name;

// ── Notifications: signal-gap alerts, Pushover's token and the notification targets ──

/** What the signal-gap alerts do, under their fields. */
export const GAP_ALERTS_ABOUT = 'A flight in the air whose tracker goes quiet this long raises a signal-gap alert, repeated about ' +
  'once a minute until updates resume (a final “signal restored”). If the silence outlasts the stop time, the flight is ' +
  'treated as ended and a final “gap alerts stopped” ends the repeats.';

/** The server's stop time when none is saved (src/settings.ts), which the field shows as its placeholder. */
export const GAP_ALERT_STOP_DEFAULT = 60;

/** The signal-gap fields as typed: the minutes before an alert, and before alerts stop (blank: the default). */
export interface GapAlertFields { after: string; stopAfter: string }

export type GapAlertRequest = { gap_alert_minutes: number; gap_alert_stop_minutes?: number };

/**
 * The signal-gap Save's PATCH /api/settings body, or why it can't be sent. A blank stop time
 * isn't sent, which leaves the server's default (it's unset until first saved).
 */
export function gapAlertRequest(f: GapAlertFields): GapAlertRequest | string {
  // Digits only: "1,000" or "5.5" isn't read as some other number of minutes.
  const minutes = (input: string, key: 'gap_alert_minutes' | 'gap_alert_stop_minutes', label: string): number | string => {
    const n = /^\d+$/.test(input.trim()) ? Number(input) : NaN;
    const [min, max] = SETTING_NUMBER_RANGES[key];
    return n >= min && n <= max
      ? n
      : label + ' must be a whole number of minutes from ' + min + ' to ' + max.toLocaleString('en-US') + '.';
  };
  const after = minutes(f.after, 'gap_alert_minutes', 'The alert time');
  if (typeof after === 'string') return after;
  if (f.stopAfter.trim() === '') return { gap_alert_minutes: after };
  const stop = minutes(f.stopAfter, 'gap_alert_stop_minutes', 'The stop time');
  return typeof stop === 'string' ? stop : { gap_alert_minutes: after, gap_alert_stop_minutes: stop };
}

/** Whether saving the fields would change the saved times: a blank stop time keeps the saved one (gapAlertRequest doesn't send it). */
export function gapAlertChanged(saved: GapAlertFields, f: GapAlertFields): boolean {
  const stopAfter = f.stopAfter.trim() || saved.stopAfter.trim();
  return f.after.trim() !== saved.after.trim() || stopAfter !== saved.stopAfter.trim();
}

/** The Pushover token's PATCH /api/settings body (blank clears it). */
export const pushoverTokenRequest = (token: string): { pushover_api_token: string } => ({ pushover_api_token: token.trim() });

export type WebhookType = Webhook['type'];
export type WebhookEvent = TrackerPushEvent;

/** A target's kinds, as the add form offers them. */
export const WEBHOOK_TYPE_CHOICES: { value: WebhookType; label: string }[] = [
  { value: 'webhook', label: 'Webhook' },
  { value: 'pushover', label: 'Pushover' },
];

/** The events a target can get (src/index.ts, NOTIFICATION_EVENT_TYPES), as the add form offers them. */
export const WEBHOOK_EVENT_CHOICES: { value: WebhookEvent; label: string }[] = [
  { value: 'takeoff', label: 'Takeoff' },
  { value: 'landing', label: 'Landing' },
  { value: 'gap', label: 'Signal gap' },
];

/** How Pushover is set up, above its token. */
export const PUSHOVER_ABOUT = 'Pushover setup is two steps. First, register one free application at pushover.net/apps/build ' +
  'and enter its token here: every Pushover target on this instance shares it. Then add a target for each person who ' +
  'should get alerts, using their own Pushover user key (from their pushover.net dashboard), not the token.';

/** What the targets get, above their list. */
export const NOTIFICATION_TARGETS_ABOUT = 'Each target gets takeoff, landing and signal-gap events, as a JSON webhook POST or a Pushover notification.';

/** A target as GET /api/webhooks lists it. */
interface WebhookRowFields {
  type: WebhookType;
  url: string;
  label: string | null;
  events: string;
  last_triggered_at: number | null;
  last_status: number | null;
}

/** A target's name: its label, else its URL (a webhook) or "Pushover". */
export const webhookTitle = (hook: Pick<WebhookRowFields, 'type' | 'url' | 'label'>): string =>
  hook.label || (hook.type === 'pushover' ? 'Pushover' : hook.url);

/** Under a target's name: its kind, its events, and its last delivery. */
export function webhookDetail(tz: string, hook: WebhookRowFields): string {
  let events: string[] = [];
  try { events = JSON.parse(hook.events); } catch { /* listed as none */ }
  const eventsText = events.map((e) => WEBHOOK_EVENT_CHOICES.find((c) => c.value === e)?.label ?? e).join(', ');
  const typeText = WEBHOOK_TYPE_CHOICES.find((c) => c.value === hook.type)?.label ?? hook.type;
  const statusText = hook.last_triggered_at
    ? 'Last: ' + (hook.last_status != null ? 'HTTP ' + hook.last_status : 'failed') + ' at ' + fmtTzDateTime(tz, hook.last_triggered_at)
    : 'Never triggered';
  return typeText + ' · ' + eventsText + ' · ' + statusText;
}

/** The add form's fields as typed; only the type's own target (url or user key) is sent. */
export interface WebhookFields {
  type: WebhookType;
  url: string;
  pushoverUserKey: string;
  label: string;
  events: WebhookEvent[];
}

/** The add form's POST /api/webhooks body, or null with no events or no target to send it to. */
export function webhookCreateRequest(f: WebhookFields): WebhookCreateRequest | null {
  const url = f.url.trim();
  const key = f.pushoverUserKey.trim();
  if (f.events.length === 0 || !(f.type === 'pushover' ? key : url)) return null;
  const label = f.label.trim() || null;
  return f.type === 'pushover'
    ? { type: f.type, pushover_user_key: key, label, events: f.events }
    : { type: f.type, url, label, events: f.events };
}

/** The PUT /api/webhooks/:id body that pauses an active target or resumes a paused one. */
export const webhookToggleRequest = (hook: { active: number | boolean }): WebhookUpdateRequest => ({ active: !hook.active });

/** The question before deleting a target. */
export const webhookDeleteQuestion = (hook: Pick<WebhookRowFields, 'type' | 'url' | 'label'>): string =>
  'Delete ' + webhookTitle(hook) + '? It gets no more notifications.';

// ── Map content: the basemaps and tile overlays ──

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

// ── Map content: regions (the editor's model and wording are region-editor.ts) ──

/** What the regions are, above their list. */
export const REGIONS_ABOUT = 'Areas that analytics adds up flight time and stops by. End a region’s name with “(Base)”, as in ' +
  '“Kodiak (Base)”, to make it a home base: analytics leaves out time spent flying to and from it, and lists its stops separately.';

// ── Map content: named points ──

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

// ── Get started: the first-run setup checklist ──

/** Above the checklist. */
export const SETUP_GUIDE_ABOUT = 'Set things up in this order: flights are tagged with a tracker’s aircraft and pilot as they arrive.';

export type SetupStepState = 'done' | 'todo' | 'optional';

/** A checklist step: the settings page that does its work, and whether to open its add form there. */
export interface SetupStep {
  title: string;
  desc: string;
  state: SetupStepState;
  page: 'general' | 'aircraft' | 'pilots' | 'trackers' | 'map-content' | 'users' | 'notifications';
  add: boolean;
}

/** What the checklist counts; a read that failed is null (nothing there). */
export interface SetupData {
  settings: Record<string, string> | null;
  trackers: { deleted?: number | boolean; assigned_aircraft: string | null; assigned_pilot: number | null }[];
  aircraft: number;
  pilots: number;
  places: number;
  users: number;
  invites: number;
  webhooks: number;
}

/** The lists the checklist counts, as fetched: null for one that couldn't be, which counts as nothing there. */
export interface SetupLists {
  regions: { features: unknown[] } | null;
  namedPoints: { features: unknown[] } | null;
  users: { users: unknown[] } | null;
  invites: { invites: unknown[] } | null;
  webhooks: { webhooks: unknown[] } | null;
}

/** SetupData's counts, from the lists. */
export const setupCounts = (l: SetupLists): Pick<SetupData, 'places' | 'users' | 'invites' | 'webhooks'> => ({
  places: (l.regions?.features.length ?? 0) + (l.namedPoints?.features.length ?? 0),
  users: l.users?.users.length ?? 0,
  invites: l.invites?.invites.length ?? 0,
  webhooks: l.webhooks?.webhooks.length ?? 0,
});

/** Whether the checklist is hidden (the setting the Hide button saves, and Show clears). */
export const setupDismissed = (settings: Record<string, string> | null): boolean => settings?.setup_dismissed === '1';

/** The PATCH /api/settings body that hides the checklist, or brings it back. */
export const setupDismissRequest = (dismissed: boolean): { setup_dismissed: string } => ({ setup_dismissed: dismissed ? '1' : '0' });

/**
 * The checklist's steps, or null when it isn't shown. Unprompted (`force` false) it shows only
 * while a required step is left (so established instances never see it) and it hasn't been
 * hidden; `force` (Show, and the checklist's own page) always lists every step.
 */
export function setupSteps(d: SetupData, force: boolean): SetupStep[] | null {
  if (!force && setupDismissed(d.settings)) return null;
  const s = d.settings;
  const trackers = d.trackers.filter((t) => !t.deleted);
  const basicsDone = !!s && s.app_name !== 'Wingbeat'
    && !(s.map_default_lat === '30' && s.map_default_lng === '0' && s.map_default_zoom === '2');
  const fleetDone = d.aircraft > 0 && d.pilots > 0;
  const trackersDone = trackers.length > 0 && trackers.every((t) =>
    (d.aircraft === 0 || t.assigned_aircraft) && (d.pilots === 0 || t.assigned_pilot != null));
  if (!force && basicsDone && fleetDone && trackersDone) return null;
  const optional = (done: boolean): SetupStepState => (done ? 'done' : 'optional');
  const required = (done: boolean): SetupStepState => (done ? 'done' : 'todo');
  return [
    { title: 'Organization basics', state: required(basicsDone), page: 'general', add: false,
      desc: 'Instance name, timezone, and the map view everyone starts from.' },
    { title: 'Aircraft and pilots', state: required(fleetDone), page: d.aircraft > 0 && d.pilots === 0 ? 'pilots' : 'aircraft',
      add: d.aircraft === 0 || d.pilots === 0,
      desc: 'Add them before trackers, so new flights are assigned automatically.' },
    { title: 'Trackers', state: required(trackersDone), page: 'trackers', add: trackers.length === 0,
      desc: 'Paste each device’s MapShare feed URL (and password, if set), assign its aircraft and pilot, and use Test feed to check it.' },
    { title: 'Regions and named points', state: optional(d.places > 0), page: 'map-content', add: false,
      desc: 'Import GeoJSON (draw it at geojson.io) or use the map editors. Named points label flight origins and destinations; a region named “… (Base)” is a home base.' },
    { title: 'Import history', state: 'optional', page: 'trackers', add: false,
      desc: 'New trackers start with the last two days. Use Import history on a tracker to bring in older flights.' },
    { title: 'Invite people', state: optional(d.users > 1 || d.invites > 0), page: 'users', add: true,
      desc: 'Create a sign-in link for each person, as a viewer or an admin.' },
    { title: 'Notifications', state: optional(d.webhooks > 0), page: 'notifications', add: false,
      desc: 'Takeoff, landing and signal-gap alerts by webhook or Pushover.' },
  ];
}
