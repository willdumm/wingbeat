/**
 * What the Flights tab shows, from the flight store's effective flights (corrections
 * applied, manual flights added): the list by month and then operator day, newest first
 * (the dashboard's flight list), the date presets and choices of the filter (core's filters),
 * one flight's detail and track, and the assignment edit's choices and request. Times are
 * in the operator's timezone (tz), with its abbreviation, through core's time.
 */
import type { Aircraft } from '@wingbeat/core/api/aircraft';
import type { AssignmentRequest } from '@wingbeat/core/api/corrections';
import type { FlightPoint } from '@wingbeat/core/api/flights';
import type { Pilot } from '@wingbeat/core/api/pilots';
import type { Tracker } from '@wingbeat/core/api/trackers';
import { flightAssignmentRequest } from '@wingbeat/core/corrections';
import {
  FLIGHT_EDIT_FIELD_NAMES, flightFieldEdited, flightOriginalText, flightRemarks,
  type EffectiveFlight, type FlightEditField,
} from '@wingbeat/core/flight-edits';
import { flightTrackFeatures, lngLat, lngLatBounds, pointFeature } from '@wingbeat/core/map-features';
import type { FilterState } from '@wingbeat/core/filters';
import { isDayOpen, isMonthOpen, monthKeyOf, monthSummary, monthTitle, type ListOpenState } from '@wingbeat/core/flight-list';
import { aircraftLabel } from '@wingbeat/core/format';
import { fmtTzTime, tzAbbrev, tzAddDays, tzDayStartUnix, tzLongDateLabel, tzOffsetAt, unixToTzDateStr } from '@wingbeat/core/time';

/** An effective flight with the fields the flight store's records carry. */
export type Flight = EffectiveFlight & {
  aircraft_tail?: string | null;
  pilot_id?: number | null;
  pilot_name?: string | null;
  points?: FlightPoint[];
  start_lat?: number | null;
  start_lon?: number | null;
  end_lat?: number | null;
  end_lon?: number | null;
};

export interface FlightRow {
  id: number;
  /** "14:05 AKDT" */
  time: string;
  /** The departure or arrival was corrected (the web's †). */
  timesEdited: boolean;
  /** "1.2 hr"; null while the flight is in progress. */
  duration: string | null;
  /** "Kodiak → Larsen Bay"; null when the flight has neither label and isn't manual. */
  route: string | null;
  routeEdited: boolean;
  manual: boolean;
  /** Removed from the log (listed only with Show Removed Flights). */
  removed: boolean;
  /** "N123AB · Jane Pilot", with "Unknown Aircraft"/"Unknown Pilot" when the instance has any. */
  assignment: string | null;
  remarks: string[];
}

export interface FlightDay {
  dayKey: string;
  /** "Mon, Oct 3, 2026" */
  title: string;
  /** The day's flights, newest first. */
  flights: Flight[];
  /** Their rows, built when first asked for: only an open day's are (see flightDays). */
  rows: () => FlightRow[];
  /** A flight has a track, so the day has a map ("Map all"). */
  mappable: boolean;
}

/** A month of days, newest first, for its heading: "November 2026" and "42 flights · 63.4 hr". */
export interface FlightMonth {
  monthKey: string;
  title: string;
  summary: string;
  days: FlightDay[];
}

/** days (newest first) grouped by month, as core's flight-list names and sums them. */
export function flightMonths(days: FlightDay[]): FlightMonth[] {
  const months: FlightMonth[] = [];
  for (const day of days) {
    const monthKey = monthKeyOf(day.dayKey);
    const month = months[months.length - 1];
    if (month?.monthKey === monthKey) month.days.push(day);
    else months.push({ monthKey, title: monthTitle(monthKey), summary: '', days: [day] });
  }
  for (const m of months) m.summary = monthSummary(m.days.flatMap((d) => d.flights));
  return months;
}

/** One entry under a month's heading: a day's heading, or one of its flights (last: the day's last). */
export type FlightListItem =
  | { kind: 'day'; key: string; day: FlightDay; open: boolean }
  | { kind: 'flight'; key: string; row: FlightRow; last: boolean };

/** A month as the list shows it: closed, it has no entries; open, its days, and the open days' flights. */
export interface FlightSection extends FlightMonth {
  open: boolean;
  data: FlightListItem[];
}

/** months as the list shows them, which are open from core's flight-list (filtered: everything). */
export function flightSections(months: FlightMonth[], state: ListOpenState, filtered: boolean): FlightSection[] {
  return months.map((m) => {
    const open = isMonthOpen(state, m.monthKey, filtered);
    const data: FlightListItem[] = [];
    if (open) {
      for (const day of m.days) {
        const dayOpen = isDayOpen(state, day.dayKey, filtered);
        data.push({ kind: 'day', key: 'day:' + day.dayKey, day, open: dayOpen });
        if (!dayOpen) continue;
        const rows = day.rows();
        rows.forEach((row, i) => data.push({ kind: 'flight', key: String(row.id), row, last: i === rows.length - 1 }));
      }
    }
    return { ...m, open, data };
  });
}

/** Whether the instance has aircraft and pilots, which decides whether a missing one reads "Unknown". */
export interface Roster {
  hasAircraft: boolean;
  hasPilots: boolean;
}

function route(f: Flight): string | null {
  const manual = !!f.edit?.manual;
  if (!f.origin_label && !f.destination_label && !manual) return null;
  const dest = f.destination_label || (f.end_time ? '?' : '');
  return (f.origin_label || '?') + ' →' + (dest ? ' ' + dest : '');
}

function assignment(f: Flight, { hasAircraft, hasPilots }: Roster): string | null {
  const parts: string[] = [];
  if (f.aircraft_tail) parts.push(f.aircraft_tail);
  else if (hasAircraft) parts.push('Unknown Aircraft');
  if (f.pilot_name) parts.push(f.pilot_name);
  else if (f.pilot_id != null || hasPilots) parts.push('Unknown Pilot');
  return parts.length ? parts.join(' · ') : null;
}

/** A flight's length ("1.5 hr"); null while it's in progress. */
const flightHours = (f: Flight) => (f.end_time ? ((f.end_time - f.start_time) / 3600).toFixed(1) + ' hr' : null);

/**
 * One flight in the list, as the dashboard's buildFlightItem() shows it. time is its "14:05
 * AKDT" (flightDays passes one worked out without Intl).
 */
export function flightRow(tz: string, f: Flight, roster: Roster, time = fmtTzTime(tz, f.start_time)): FlightRow {
  return {
    id: f.id,
    time,
    timesEdited: flightFieldEdited(f, 'start_time') || flightFieldEdited(f, 'end_time'),
    duration: flightHours(f),
    route: route(f),
    routeEdited: flightFieldEdited(f, 'origin_label') || flightFieldEdited(f, 'destination_label'),
    manual: !!f.edit?.manual,
    removed: !!f.edit?.excluded,
    assignment: assignment(f, roster),
    remarks: flightRemarks(f),
  };
}

/**
 * What VoiceOver reads for a row, which is one button: its text in order, with the web's †
 * marks said as "corrected", and "in progress" for a flight with no end yet.
 */
export function flightRowLabel(row: FlightRow): string {
  return [
    row.time, row.timesEdited && 'corrected time', row.route, row.routeEdited && 'corrected route',
    row.manual && 'manual', row.removed && 'removed', row.assignment, ...row.remarks, row.duration ?? 'in progress',
  ].filter(Boolean).join(', ');
}

/**
 * flights (sorted by start time, as getAll() returns them; sorted here if not) as operator
 * days, newest first. It runs over every cached flight on the Flights tab's first render, and
 * an Intl call is slow on Hermes (formatting each flight's day and time took seconds with a
 * few thousand), so each day's bounds are worked out once (operatorDay), a flight inside them
 * joins it without formatting, and a day's rows wait until it's open (most days are closed).
 */
export function flightDays(tz: string, flights: Flight[], roster: Roster): FlightDay[] {
  const sorted = flights.every((f, i) => i === 0 || flights[i - 1].start_time <= f.start_time)
    ? flights : [...flights].sort((a, b) => a.start_time - b.start_time);
  const days: FlightDay[] = [];
  let day: FlightDay | null = null;
  // The current day's first second: going back in time, a flight before it starts a new day.
  let dayStart = Infinity;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const f = sorted[i];
    if (!day || f.start_time < dayStart) {
      const od = operatorDay(tz, f.start_time);
      dayStart = od.start;
      days.push(day = newDay(tz, roster, od));
    }
    day.flights.push(f);
    if (f.points?.length) day.mappable = true;
  }
  return days;
}

/** An operator day's key, its first second, and its UTC offset when no DST change falls in it. */
interface OperatorDay {
  dayKey: string;
  start: number;
  offset: number | null;
}

/**
 * The operator day of an instant (its day's newest flight, as flightDays asks), in two Intl
 * calls: the instant's offset gives its local midnight, which is the day's start when the
 * offset there is the same (no DST change between). On a change day, core's tzDayStartUnix
 * works it out, and offset is null.
 */
function operatorDay(tz: string, unix: number): OperatorDay {
  const offset = tzOffsetAt(tz, unix);
  const local = unix + offset;
  const dayKey = new Date(local * 1000).toISOString().slice(0, 10);
  const midnight = unix - (((local % 86400) + 86400) % 86400);
  if (tzOffsetAt(tz, midnight) === offset) return { dayKey, start: midnight, offset };
  const [y, m, d] = dayKey.split('-').map(Number);
  return { dayKey, start: tzDayStartUnix(tz, y, m, d), offset: null };
}

/**
 * A day whose rows are built when first asked for. With the day's offset, a row's time is
 * worked out from it and the zone abbreviation found once, rather than two Intl calls a
 * flight: a filtered list opens every day it shows.
 */
function newDay(tz: string, roster: Roster, { dayKey, offset }: OperatorDay): FlightDay {
  let rows: FlightRow[] | null = null;
  const timeOf = (abbrev: string) => (f: Flight) =>
    new Date((f.start_time + offset!) * 1000).toISOString().slice(11, 16) + ' ' + abbrev;
  const day: FlightDay = {
    dayKey, title: tzLongDateLabel(dayKey), flights: [], mappable: false,
    rows: () => {
      if (rows) return rows;
      const time = offset == null || !day.flights.length ? null : timeOf(tzAbbrev(tz, day.flights[0].start_time));
      return (rows = day.flights.map((f) => flightRow(tz, f, roster, time ? time(f) : undefined)));
    },
  };
  return day;
}

// ── The filter ──

export const DATE_PRESETS = [
  { id: 'all', label: 'Any time', days: null },
  { id: 'today', label: 'Today', days: 1 },
  { id: '7d', label: 'Last 7 days', days: 7 },
  { id: '30d', label: 'Last 30 days', days: 30 },
  { id: '90d', label: 'Last 90 days', days: 90 },
  { id: 'custom', label: 'Custom', days: null },
] as const;
export type DatePresetId = (typeof DATE_PRESETS)[number]['id'];

/**
 * The operator days a preset covers as of now (Unix seconds): its last `days` days, today
 * included. Custom sets none: the filter's own From and To apply.
 */
export function presetDateRange(tz: string, now: number, id: DatePresetId): Partial<Pick<FilterState, 'dateFrom' | 'dateTo'>> {
  if (id === 'custom') return {};
  const days = DATE_PRESETS.find((p) => p.id === id)?.days ?? null;
  if (days == null) return { dateFrom: null, dateTo: null };
  return { dateFrom: tzAddDays(unixToTzDateStr(tz, now), 1 - days), dateTo: null };
}

/**
 * The filter's From and To when Custom is picked: the preset's range as it was, through
 * today (the last 30 days from Any time).
 */
export function customDateRange(tz: string, now: number, from: DatePresetId): Pick<FilterState, 'dateFrom' | 'dateTo'> {
  const today = unixToTzDateStr(tz, now);
  return { dateFrom: presetDateRange(tz, now, from).dateFrom ?? tzAddDays(today, -29), dateTo: today };
}

export interface FilterChoice<V> {
  value: V;
  label: string;
}

/**
 * What the filter offers, as the web's shared filter section does: the trackers (and
 * "Manual entries" when there are manual flights), the pilots and the aircraft (each with
 * its "none"), the inactive pilots and aircraft too, since old flights have them.
 */
export function filterChoices(
  flights: Flight[],
  { trackers, pilots, aircraft }: { trackers: Pick<Tracker, 'id' | 'name'>[]; pilots: Pick<Pilot, 'id' | 'name'>[]; aircraft: Pick<Aircraft, 'tail_number'>[] },
): { trackers: FilterChoice<FilterState['trackerIds'][number]>[]; pilots: FilterChoice<FilterState['pilotIds'][number]>[]; aircraft: FilterChoice<FilterState['aircraftTails'][number]>[] } {
  return {
    trackers: [
      ...trackers.map((t) => ({ value: t.id, label: t.name })),
      ...(flights.some((f) => f.tracker_id == null) ? [{ value: '__manual__' as const, label: 'Manual entries' }] : []),
    ],
    pilots: [...pilots.map((p) => ({ value: p.id, label: p.name })), { value: '__null__' as const, label: 'No pilot' }],
    aircraft: [...aircraft.map((a) => ({ value: a.tail_number, label: a.tail_number })), { value: '__null__' as const, label: 'No aircraft' }],
  };
}

/** values with value added, or removed if it's there. */
export function toggled<V>(values: V[], value: V): V[] {
  return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
}

// ── One flight ──

export interface DetailField {
  label: string;
  value: string;
  /** The tracker's value, when this one is a correction ("Tracker: 08:05"). */
  tracker?: string;
}

/**
 * The detail's title (the date), its one-line summary (route and duration, for the collapsed
 * panel) and fields: departure, arrival, duration, origin, destination, aircraft, pilot.
 */
export function flightDetail(tz: string, f: Flight, roster: Roster): { title: string; summary: string; fields: DetailField[]; remarks: string[]; manual: boolean } {
  const edited = (field: FlightEditField) => flightFieldEdited(f, field)
    ? { tracker: 'Tracker: ' + flightOriginalText(tz, field, f.edit!.original[field]) }
    : {};
  const fields: DetailField[] = [
    { label: FLIGHT_EDIT_FIELD_NAMES.start_time, value: fmtTzTime(tz, f.start_time), ...edited('start_time') },
    { label: FLIGHT_EDIT_FIELD_NAMES.end_time, value: f.end_time ? fmtTzTime(tz, f.end_time) : 'In progress', ...edited('end_time') },
  ];
  const duration = flightHours(f);
  if (duration) fields.push({ label: 'Duration', value: duration });
  fields.push(
    { label: FLIGHT_EDIT_FIELD_NAMES.origin_label, value: f.origin_label || '—', ...edited('origin_label') },
    { label: FLIGHT_EDIT_FIELD_NAMES.destination_label, value: f.destination_label || '—', ...edited('destination_label') },
    { label: 'Aircraft', value: f.aircraft_tail || (roster.hasAircraft ? 'Unknown Aircraft' : '—') },
    { label: 'Pilot', value: f.pilot_name || (f.pilot_id != null || roster.hasPilots ? 'Unknown Pilot' : '—') },
  );
  return {
    title: tzLongDateLabel(unixToTzDateStr(tz, f.start_time)),
    summary: [
      (f.origin_label || '—') + ' → ' + (f.destination_label || '—'),
      duration ?? 'In progress',
    ].join(' · '),
    fields,
    remarks: flightRemarks(f),
    manual: !!f.edit?.manual,
  };
}

// The least a fit spans, so a single point doesn't open at the map's full zoom.
const MIN_BOUNDS_DEG = 0.05;

/**
 * The bounds of coords, widened to at least MIN_BOUNDS_DEG each way; null when there are none.
 */
export function bboxOf(coords: [number, number][]): [number, number, number, number] | null {
  const bounds = lngLatBounds(coords);
  if (!bounds) return null;
  const [w, s, e, n] = bounds;
  const pad = (lo: number, hi: number) => Math.max(0, (MIN_BOUNDS_DEG - (hi - lo)) / 2);
  return [w - pad(w, e), s - pad(s, n), e + pad(w, e), n + pad(s, n)];
}

/**
 * The flight's track as a line, and its start and end as points (a manual flight's
 * named-point coordinates when it has no track), for the detail's map. bounds is bboxOf's;
 * it's null when there's nothing to show.
 */

export function flightTrack(f: Flight, colors: { track: string; start: string; end: string }): {
  line: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  ends: GeoJSON.FeatureCollection<GeoJSON.Point>;
  bounds: [number, number, number, number] | null;
} {
  const points = f.points ?? [];
  const named = (lat: number | null | undefined, lon: number | null | undefined) => (lat != null && lon != null ? [{ lat, lon }] : []);
  // Without a track, a manual flight's named points: where it left and landed.
  const { lines, dots } = points.length
    ? flightTrackFeatures(points, { ...colors, end: f.end_time ? colors.end : null }, f.id)
    : { lines: [], dots: [
        ...named(f.start_lat, f.start_lon).map((p) => pointFeature(p, { color: colors.start }, 'start')),
        ...(f.end_time ? named(f.end_lat, f.end_lon) : []).map((p) => pointFeature(p, { color: colors.end }, 'end')),
      ] };
  return {
    line: { type: 'FeatureCollection', features: lines },
    ends: { type: 'FeatureCollection', features: dots },
    bounds: bboxOf(points.length ? points.map(lngLat) : dots.map((d) => d.geometry.coordinates)),
  };
}

// ── The assignment edit ──

/**
 * The aircraft and pilots the edit offers: the active ones, plus the flight's own if it's
 * inactive (as the web's flight form does), and "none" (a manual flight always has a pilot).
 */
export function assignmentChoices(
  f: Flight,
  aircraft: Pick<Aircraft, 'tail_number' | 'name' | 'active'>[],
  pilots: Pick<Pilot, 'id' | 'name' | 'active'>[],
): { aircraft: FilterChoice<string | null>[]; pilots: FilterChoice<number | null>[] } {
  return {
    aircraft: [
      { value: null, label: 'Unknown Aircraft' },
      ...aircraft.filter((a) => a.active || a.tail_number === f.aircraft_tail)
        .map((a) => ({ value: a.tail_number, label: aircraftLabel(a) })),
    ],
    pilots: [
      ...(f.edit?.manual ? [] : [{ value: null, label: 'Unknown Pilot' }]),
      ...pilots.filter((p) => p.active || p.id === f.pilot_id).map((p) => ({ value: p.id, label: p.name })),
    ],
  };
}

/** PUT /api/flights/assignment's body for what changed, or null when nothing did. */
export function assignmentRequest(f: Flight, aircraftTail: string | null, pilotId: number | null): AssignmentRequest | null {
  const assign: { aircraft_tail?: string | null; pilot_id?: number | null } = {};
  if (aircraftTail !== (f.aircraft_tail ?? null)) assign.aircraft_tail = aircraftTail;
  if (pilotId !== (f.pilot_id ?? null)) assign.pilot_id = pilotId;
  return Object.keys(assign).length ? flightAssignmentRequest([f], assign) : null;
}
