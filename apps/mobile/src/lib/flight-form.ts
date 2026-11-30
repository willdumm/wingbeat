/**
 * The flight form's app-side logic (the web's flight editor, src/shared/flight-editor.ts):
 * a new manual flight's fields, the pickers' choices, and the named points suggested for the
 * origin and destination as they're typed (they take any text, as the web's field does), and
 * a tracked flight's notes on what its tracker recorded. Filling, reading and validating the
 * fields, and the save's request, are core's (corrections.ts: flightFormFieldsOf,
 * readFlightForm, flightSaveRequest).
 */
import type { Aircraft } from '@wingbeat/core/api/aircraft';
import type { NamedPointsResponse } from '@wingbeat/core/api/named-points';
import type { Pilot } from '@wingbeat/core/api/pilots';
import type { FlightFormFields, TrackerOriginal } from '@wingbeat/core/corrections';
import { FLIGHT_EDIT_FIELD_NAMES, flightFieldEdited, flightOriginalText, type FlightEdit, type FlightEditField } from '@wingbeat/core/flight-edits';
import { aircraftLabel } from '@wingbeat/core/settings/aircraft';
import { tzDateLabel, unixToTzDateStr, unixToTzTime } from '@wingbeat/core/time';
import type { FilterChoice } from './flights';

/** A named point, as the form picks it. */
export interface Place {
  name: string;
  lat: number;
  lon: number;
}

export function placesOf(points: NamedPointsResponse): Place[] {
  return points.features
    .map((f) => ({ name: f.properties.name, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A label's named-point coordinates, or nulls (flightSaveRequest's coords). */
export function placeCoords(places: Place[], label: string | null): [number | null, number | null] {
  const p = label ? places.find((x) => x.name === label) : undefined;
  return p ? [p.lat, p.lon] : [null, null];
}

/**
 * A new manual flight on date for pilotId (the duty log's pilot). The native time pickers
 * need a value, so Dep and Arr start equal: the save refuses that until the times are set.
 */
export function newFlightFields(date: string, pilotId: number | null): FlightFormFields {
  return {
    date, dep: '08:00', arr: '08:00', origin: '', dest: '', aircraft: '',
    pilot: pilotId == null ? '' : String(pilotId), part: '135', pay: 'paid', remark: '',
  };
}

/**
 * The named points to suggest for a typed origin or destination, at most limit: those whose
 * name starts with the text first, then those with a word that does, then any that contain
 * it, ignoring case, each in name order. Nothing for empty text or a named point's exact name.
 */
export function placeSuggestions(places: Place[], text: string, limit = 5): string[] {
  const t = text.trim().toLowerCase();
  if (!t || places.some((p) => p.name === text.trim())) return [];
  const rank = (name: string) => {
    const n = name.toLowerCase();
    return n.startsWith(t) ? 0 : n.split(/[\s/(),-]+/).some((w) => w.startsWith(t)) ? 1 : n.includes(t) ? 2 : -1;
  };
  return places.map((p) => ({ name: p.name, rank: rank(p.name) }))
    .filter((p) => p.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((p) => p.name);
}

export interface FlightFormChoices {
  aircraft: FilterChoice<string>[];
  pilots: FilterChoice<string>[];
}

/**
 * The pickers' choices: the active aircraft and pilots (and the form's own, if inactive). A
 * manual flight's pilot can't be unknown, so it has Choose… only until one is picked; a
 * tracked flight's can (tracked).
 */
export function flightFormChoices(
  fields: FlightFormFields,
  aircraft: Pick<Aircraft, 'tail_number' | 'name' | 'active'>[],
  pilots: Pick<Pilot, 'id' | 'name' | 'active'>[],
  tracked: boolean,
): FlightFormChoices {
  return {
    aircraft: [
      { value: '', label: 'Unknown Aircraft' },
      ...aircraft.filter((a) => a.active || a.tail_number === fields.aircraft)
        .map((a) => ({ value: a.tail_number, label: aircraftLabel(a) })),
    ],
    pilots: [
      ...(tracked ? [{ value: '', label: 'Unknown Pilot' }] : fields.pilot === '' ? [{ value: '', label: 'Choose…' }] : []),
      ...pilots.filter((p) => p.active || String(p.id) === fields.pilot).map((p) => ({ value: String(p.id), label: p.name })),
    ],
  };
}

/**
 * A tracked flight's notes, as the web's form gives them: the tracker's own flight (by Revert
 * to Tracker), and under the times and the places the tracker's value of each one corrected,
 * e.g. "Tracker Dep: 09:00".
 */
export function trackerNotes(tz: string, f: { edit?: FlightEdit | null }, orig: TrackerOriginal): { flight: string; times: string[]; places: string[] } {
  const was = (fields: FlightEditField[]) => fields.filter((field) => flightFieldEdited(f, field))
    .map((field) => 'Tracker ' + FLIGHT_EDIT_FIELD_NAMES[field] + ': ' + flightOriginalText(tz, field, f.edit!.original[field]));
  return {
    flight: 'Corrections show everywhere except the recorded track. Tracker: ' + tzDateLabel(unixToTzDateStr(tz, orig.start_time)) +
      ', ' + unixToTzTime(tz, orig.start_time) + '–' + unixToTzTime(tz, orig.end_time) + ', ' +
      (orig.origin_label || '—') + ' → ' + (orig.destination_label || '—') + '.',
    times: was(['start_time', 'end_time']),
    places: was(['origin_label', 'destination_label']),
  };
}
