import { NOTHING_OPEN, withDayOpen, withDaysShown } from '@wingbeat/core/flight-list';
import { fmtTzTime } from '@wingbeat/core/time';
import type { FlightCorrection, FlightEdit } from '@wingbeat/core/flight-edits';
import {
  assignmentChoices, assignmentRequest, filterChoices, flightDays, flightDetail, flightMonths, flightRow, flightRowLabel, flightSections, flightTrack,
  customDateRange, presetDateRange, toggled, type Flight,
} from '@/lib/flights';

const TZ = 'America/Anchorage';
// 2026-07-01 08:00 AKDT (16:00 UTC).
const JUL1_0800 = Date.UTC(2026, 6, 1, 16) / 1000;
const roster = { hasAircraft: true, hasPilots: true };

const flight = (over: Partial<Flight>): Flight => ({
  id: 1, tracker_id: 7, start_time: JUL1_0800, end_time: JUL1_0800 + 4320,
  origin_label: 'Kodiak', destination_label: 'Larsen Bay', aircraft_tail: 'N123AB', pilot_id: 3, pilot_name: 'Jane Pilot',
  points: [], ...over,
});
const edit = (over: Partial<FlightEdit>): FlightEdit => ({
  entry: { id: 9 } as FlightCorrection, manual: false, part91: false, unpaid: false, remark: null, excluded: false, original: {}, ...over,
});

test('a row: zoned time, duration, route, assignment and remarks, as the dashboard shows them', () => {
  expect(flightRow(TZ, flight({}), roster)).toEqual({
    id: 1, time: '08:00 AKDT', timesEdited: false, duration: '1.2 hr', route: 'Kodiak → Larsen Bay',
    routeEdited: false, manual: false, removed: false, assignment: 'N123AB · Jane Pilot', remarks: [],
  });
  const corrected = flight({
    end_time: null, destination_label: null, aircraft_tail: null, pilot_id: null, pilot_name: null,
    edit: edit({ part91: true, remark: 'Ferry', original: { start_time: JUL1_0800 - 300 } }),
  });
  expect(flightRow(TZ, corrected, roster)).toMatchObject({
    timesEdited: true, duration: null, route: 'Kodiak →', assignment: 'Unknown Aircraft · Unknown Pilot',
    remarks: ['Part 91', 'Ferry'],
  });
  expect(flightRow(TZ, flight({ aircraft_tail: null, pilot_id: null, pilot_name: null }), { hasAircraft: false, hasPilots: false }).assignment)
    .toBeNull();
  expect(flightRow(TZ, flight({ tracker_id: null, origin_label: null, destination_label: null, edit: edit({ manual: true }) }), roster))
    .toMatchObject({ manual: true, route: '? → ?' });
  expect(flightRow(TZ, flight({ edit: edit({ excluded: true }) }), roster).removed).toBe(true);
});

test('days are operator days, newest first', () => {
  // 23:30 AKDT on Jul 1 is Jul 2 in UTC, but Jul 1 in Anchorage.
  const flights = [
    flight({ id: 1 }),
    flight({ id: 2, start_time: JUL1_0800 + 15.5 * 3600 }),
    flight({ id: 3, start_time: JUL1_0800 + 24 * 3600 }),
  ];
  // A day with a tracked flight can be mapped.
  flights[1].points = [{ t: JUL1_0800, lat: 57, lon: -152, v: 0, e: 0, c: 0 }];
  const days = flightDays(TZ, flights, roster);
  expect(days.map((d) => [d.dayKey, d.title, d.rows().map((r) => r.id), d.mappable])).toEqual([
    ['2026-07-02', 'Thu, Jul 2, 2026', [3], false],
    ['2026-07-01', 'Wed, Jul 1, 2026', [2, 1], true],
  ]);
});

test('days split at the operator midnight, on a DST change too, and unsorted flights still land on their day', () => {
  // Anchorage springs forward at 02:00 on 2026-03-08: midnight is 09:00 UTC that day.
  const MAR8 = Date.UTC(2026, 2, 8, 9) / 1000;
  const at = (id: number, start_time: number) => flight({ id, start_time });
  const keys = (fs: Flight[]) => flightDays(TZ, fs, roster).map((d) => [d.dayKey, d.flights.map((f) => f.id)]);
  expect(keys([at(1, MAR8 - 1), at(2, MAR8), at(3, MAR8 + 3 * 3600), at(4, MAR8 + 86400 - 3600 - 1), at(5, MAR8 + 86400 - 3600)])).toEqual([
    ['2026-03-09', [5]],
    ['2026-03-08', [4, 3, 2]],
    ['2026-03-07', [1]],
  ]);
  expect(keys([at(1, MAR8 + 3600), at(2, MAR8 - 3600), at(3, MAR8 + 7200)])).toEqual([
    ['2026-03-08', [3, 1]],
    ['2026-03-07', [2]],
  ]);
});

test('a row’s VoiceOver label: its text in order, corrections and a flight in progress said', () => {
  const row = flightRow(TZ, flight({}), roster);
  expect(flightRowLabel(row)).toBe('08:00 AKDT, Kodiak → Larsen Bay, N123AB · Jane Pilot, 1.2 hr');
  expect(flightRowLabel({ ...row, timesEdited: true, routeEdited: true, manual: true, duration: null, remarks: ['Part 91'] }))
    .toBe('08:00 AKDT, corrected time, Kodiak → Larsen Bay, corrected route, manual, N123AB · Jane Pilot, Part 91, in progress');
});

test('a day’s row times, worked out from its offset, match core’s: DST change days, other zones', () => {
  const MAR8 = Date.UTC(2026, 2, 8, 9) / 1000; // Anchorage's midnight on its spring-forward day (02:00)
  const rowTimes = (tz: string, starts: number[]) => {
    const fs = starts.map((start_time, i) => flight({ id: i + 1, start_time })).sort((a, b) => a.start_time - b.start_time);
    expect(flightDays(tz, fs, roster).flatMap((d) => d.rows().map((r) => [r.id, r.time])))
      .toEqual(fs.slice().reverse().map((f) => [f.id, fmtTzTime(tz, f.start_time)]));
  };
  // Mar 8's newest flight after the change (the Intl fallback), then before it (its offset).
  rowTimes(TZ, [MAR8 - 3600, MAR8 + 3600, MAR8 + 4 * 3600, JUL1_0800, JUL1_0800 + 3 * 3600 + 59, Date.UTC(2026, 0, 5, 23, 30) / 1000]);
  rowTimes(TZ, [MAR8 + 60, MAR8 + 3600]);
  rowTimes('Asia/Kolkata', [JUL1_0800, JUL1_0800 + 1800]);
  rowTimes('Asia/Kathmandu', [JUL1_0800, JUL1_0800 + 1800]);
});

test('a day without a DST change formats its rows with one Intl call, not two a flight', () => {
  const fs = [0, 1, 2, 3, 4].map((h) => flight({ id: h + 1, start_time: JUL1_0800 + h * 3600 }));
  const [day] = flightDays(TZ, fs, roster);
  const spy = jest.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
  try {
    day.rows();
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
});

test('sections: months with their days and the open days’ flights; a closed month has none; filtered, everything is open', () => {
  const DAY = 86400;
  const at = (id: number, start_time: number) => flight({ id, start_time, end_time: start_time + 4320 });
  const fs = [at(1, JUL1_0800 - DAY), at(2, JUL1_0800), at(3, JUL1_0800 + DAY)];
  const months = flightMonths(flightDays(TZ, fs, roster));
  expect(months.map((m) => [m.monthKey, m.title, m.summary, m.days.length])).toEqual([
    ['2026-07', 'July 2026', '2 flights · 2.4 hr', 2],
    ['2026-06', 'June 2026', '1 flight · 1.2 hr', 1],
  ]);
  const state = withDayOpen(withDaysShown(NOTHING_OPEN, ['2026-07-02', '2026-07-01', '2026-06-30']), '2026-07-01', false);
  const shape = (filtered: boolean) => flightSections(months, state, filtered).map((s) => [s.open, s.data.map((i) => i.key)]);
  expect(shape(false)).toEqual([[true, ['day:2026-07-02', '3', 'day:2026-07-01']], [true, ['day:2026-06-30', '1']]]);
  expect(flightSections(months, withDaysShown(NOTHING_OPEN, ['2026-07-02']), false).map((s) => s.open)).toEqual([true, false]);
  expect(shape(true)).toEqual([[true, ['day:2026-07-02', '3', 'day:2026-07-01', '2']], [true, ['day:2026-06-30', '1']]]);
});

test('date presets count back from the operator day, today included', () => {
  // 2026-07-02 05:00 UTC is still Jul 1 in Anchorage.
  const now = Date.UTC(2026, 6, 2, 5) / 1000;
  expect(presetDateRange(TZ, now, 'all')).toEqual({ dateFrom: null, dateTo: null });
  expect(presetDateRange(TZ, now, 'today')).toEqual({ dateFrom: '2026-07-01', dateTo: null });
  expect(presetDateRange(TZ, now, '7d')).toEqual({ dateFrom: '2026-06-25', dateTo: null });
  expect(presetDateRange(TZ, now, 'custom')).toEqual({});
  expect(customDateRange(TZ, now, '7d')).toEqual({ dateFrom: '2026-06-25', dateTo: '2026-07-01' });
  expect(customDateRange(TZ, now, 'all')).toEqual({ dateFrom: '2026-06-02', dateTo: '2026-07-01' });
  expect(toggled([1, 2], 2)).toEqual([1]);
  expect(toggled([1], 2)).toEqual([1, 2]);
});

test('filter choices: manual entries only when there are manual flights, and each list its none', () => {
  const lists = { trackers: [{ id: 7, name: 'Tracker 7' }], pilots: [{ id: 3, name: 'Jane Pilot' }], aircraft: [{ tail_number: 'N123AB' }] };
  const c = filterChoices([flight({})], lists);
  expect(c.trackers.map((x) => x.value)).toEqual([7]);
  expect(c.pilots.map((x) => x.value)).toEqual([3, '__null__']);
  expect(c.aircraft.map((x) => x.value)).toEqual(['N123AB', '__null__']);
  expect(filterChoices([flight({ tracker_id: null })], lists).trackers.map((x) => x.value)).toEqual([7, '__manual__']);
});

test('the detail shows a corrected field with the tracker’s value', () => {
  const f = flight({ origin_label: 'Kodiak Muni', edit: edit({ original: { origin_label: 'Kodiak', end_time: JUL1_0800 + 3600 } }) });
  const d = flightDetail(TZ, f, roster);
  expect(d.title).toBe('Wed, Jul 1, 2026');
  expect(d.summary).toBe('Kodiak Muni → Larsen Bay · 1.2 hr');
  expect(d.fields).toEqual([
    { label: 'Dep', value: '08:00 AKDT' },
    { label: 'Arr', value: '09:12 AKDT', tracker: 'Tracker: 09:00' },
    { label: 'Duration', value: '1.2 hr' },
    { label: 'Origin', value: 'Kodiak Muni', tracker: 'Tracker: Kodiak' },
    { label: 'Dest', value: 'Larsen Bay' },
    { label: 'Aircraft', value: 'N123AB' },
    { label: 'Pilot', value: 'Jane Pilot' },
  ]);
  const open = flightDetail(TZ, flight({ end_time: null, destination_label: null }), roster);
  expect(open.fields[1].value).toBe('In progress');
  expect(open.summary).toBe('Kodiak → — · In progress');
});

test('the track: its line, start and end, and bounds; a manual flight’s named points', () => {
  const colors = { track: 'T', start: 'S', end: 'E' };
  const p = (lon: number, lat: number) => ({ t: 0, lat, lon, v: null, e: null, c: null });
  const tr = flightTrack(flight({ points: [p(-152.4, 57.7), p(-153, 57.9), p(-153.9, 57.5)] }), colors);
  expect(tr.line.features[0].geometry.coordinates).toHaveLength(3);
  expect(tr.ends.features.map((f) => [f.geometry.coordinates, f.properties!.color])).toEqual([[[-152.4, 57.7], 'S'], [[-153.9, 57.5], 'E']]);
  expect(tr.bounds).toEqual([-153.9, 57.5, -152.4, 57.9]);

  const manual = flightTrack(flight({ start_lon: -152.4, start_lat: 57.7, end_lon: null, end_lat: null }), colors);
  expect(manual.line.features).toEqual([]);
  expect(manual.ends.features).toHaveLength(1);
  // A single point still gets a box to fit.
  expect(manual.bounds![2] - manual.bounds![0]).toBeCloseTo(0.05);
  expect(flightTrack(flight({}), colors).bounds).toBeNull();
});

test('assignment: active choices plus the flight’s own, and a request with only what changed', () => {
  const aircraft = [
    { tail_number: 'N123AB', name: 'Beaver', active: 0 },
    { tail_number: 'N456CD', name: null, active: 1 },
    { tail_number: 'N789EF', name: null, active: 0 },
  ];
  const pilots = [{ id: 3, name: 'Jane Pilot', active: 1 }, { id: 4, name: 'Old Pilot', active: 0 }];
  const f = flight({});
  const c = assignmentChoices(f, aircraft, pilots);
  expect(c.aircraft.map((x) => x.label)).toEqual(['Unknown Aircraft', 'N123AB – Beaver', 'N456CD']);
  expect(c.pilots.map((x) => x.value)).toEqual([null, 3]);
  // A manual flight always has a pilot.
  expect(assignmentChoices(flight({ edit: edit({ manual: true }) }), aircraft, pilots).pilots.map((x) => x.value)).toEqual([3]);

  expect(assignmentRequest(f, 'N123AB', 3)).toBeNull();
  expect(assignmentRequest(f, 'N456CD', 3)).toEqual({ flight_ids: [1], entry_ids: [], aircraft_tail: 'N456CD' });
  expect(assignmentRequest(f, 'N123AB', null)).toEqual({ flight_ids: [1], entry_ids: [], pilot_id: null });
  const manual = flight({ id: -9, tracker_id: null, edit: edit({ manual: true }) });
  expect(assignmentRequest(manual, null, 3)).toEqual({ flight_ids: [], entry_ids: [9], aircraft_tail: null });
});
