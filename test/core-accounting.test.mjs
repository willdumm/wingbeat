// @wingbeat/core/accounting, imported directly: a flight's hours split between the
// regions it flew to (home bases take none), stops per region, and both per operator
// month. The timezone and the regions are parameters; the page's global binds the
// timezone (checked through the shipped bundle at the end).

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore, plain, TZ } from './core.mjs';
import { loadEngine } from './harness.mjs';
import { REGIONS, KODIAK, SPINE, KATMAI, AWAY } from './regions-fixture.mjs';

const accounting = await importCore('accounting');
const time = await importCore('time');
const regions = await importCore('regions');

const at = (s) => time.tzLocalToEpoch(TZ, ...s.split(' '));
// A flight from a to b ([lat, lon], or [null, null] for a manual flight's unpicked
// endpoint), starting at the operator's local time, lasting hours.
const flight = (a, b, start, hours) => ({
  start_time: at(start), end_time: at(start) + hours * 3600,
  start_lat: a[0], start_lon: a[1], end_lat: b[0], end_lon: b[1],
});
const NOWHERE = [null, null];

describe('computeWeightedEndpoints', () => {
  test('between two away regions, half the hours each', () => {
    assert.deepEqual(accounting.computeWeightedEndpoints(REGIONS, flight(SPINE, KATMAI, '2026-10-01 09:00', 2)), [
      { lat: SPINE[0], lon: SPINE[1], weight: 1 },
      { lat: KATMAI[0], lon: KATMAI[1], weight: 1 },
    ]);
  });

  test('from or to a home base, all the hours to the other end; base to base, none', () => {
    assert.deepEqual(accounting.computeWeightedEndpoints(REGIONS, flight(KODIAK, KATMAI, '2026-10-01 09:00', 2)),
      [{ lat: KATMAI[0], lon: KATMAI[1], weight: 2 }]);
    assert.deepEqual(accounting.computeWeightedEndpoints(REGIONS, flight(SPINE, KODIAK, '2026-10-01 09:00', 1.5)),
      [{ lat: SPINE[0], lon: SPINE[1], weight: 1.5 }]);
    assert.deepEqual(accounting.computeWeightedEndpoints(REGIONS, flight(KODIAK, KODIAK, '2026-10-01 09:00', 1)), []);
  });

  test('before the regions load, nothing is a home base', () => {
    assert.equal(accounting.computeWeightedEndpoints(null, flight(KODIAK, KATMAI, '2026-10-01 09:00', 2)).length, 2);
  });
});

describe('region hours and stops', () => {
  const flights = [
    flight(KODIAK, KATMAI, '2026-10-01 09:00', 2),
    flight(KATMAI, SPINE, '2026-10-01 12:00', 1),
    flight(SPINE, KODIAK, '2026-10-01 14:00', 0.5),
    flight(KODIAK, AWAY, '2026-10-02 09:00', 3),
    flight(NOWHERE, KODIAK, '2026-10-03 09:00', 1),
  ];

  test('computeRegionHours: each region’s attributed hours', () => {
    assert.deepEqual(accounting.computeRegionHours(REGIONS, flights),
      { Katmai: 2.5, 'Kodiak Spine': 1, Other: 3, 'Unknown location': 1 });
  });

  test('computeRegionStops: flights that ended in each region, home bases included', () => {
    assert.deepEqual(accounting.computeRegionStops(REGIONS, flights),
      { Katmai: 1, 'Kodiak Spine': 1, Kodiak: 2, Other: 1 });
  });

  test('no flights, no totals', () => {
    assert.deepEqual(accounting.computeRegionHours(REGIONS, []), {});
    assert.deepEqual(accounting.computeRegionStops(REGIONS, []), {});
  });
});

describe('computeMonthlyAccounting', () => {
  // 20:00 AKDT on Oct 31 is 04:00 UTC on Nov 1: an October flight.
  const flights = [
    flight(KODIAK, KATMAI, '2026-10-31 20:00', 2),
    flight(KODIAK, SPINE, '2026-11-01 08:00', 1),
    flight(KODIAK, KATMAI, '2026-09-15 08:00', 1),
  ];

  test('by operator month of the start time, in first-seen order', () => {
    const months = accounting.computeMonthlyAccounting(TZ, REGIONS, flights);
    assert.deepEqual([...months.keys()], ['2026-10', '2026-11', '2026-09']);
    assert.deepEqual(months.get('2026-10'), { hours: { Katmai: 2 }, stops: { Katmai: 1 } });
    assert.deepEqual(months.get('2026-11'), { hours: { 'Kodiak Spine': 1 }, stops: { 'Kodiak Spine': 1 } });
  });

  test('in another operator timezone the same instant is another month', () => {
    const months = accounting.computeMonthlyAccounting('Europe/Berlin', REGIONS, flights);
    assert.deepEqual([...months.keys()], ['2026-11', '2026-09']);
  });
});

describe('the accounting tables', () => {
  const flights = [
    flight(KODIAK, KATMAI, '2026-10-31 20:00', 2),
    flight(KODIAK, SPINE, '2026-11-01 08:00', 1),
    flight(SPINE, KODIAK, '2026-11-02 08:00', 1),
  ];

  test('the months with hours or stops, newest first', () => {
    const months = accounting.accountingMonths(TZ, REGIONS, flights);
    assert.deepEqual(months.map((m) => [m.key, m.totalHours, m.totalStops]), [['2026-11', 2, 2], ['2026-10', 2, 1]]);
    assert.equal(accounting.accountingMonthLabel('2026-11'), 'November 2026');
    assert.deepEqual(accounting.accountingMonths(TZ, REGIONS, []), []);
  });

  test('a total’s rows: the home bases’ stops first, then the regions by hours, stop shares away from base', () => {
    const [nov] = accounting.accountingMonths(TZ, REGIONS, flights);
    const rows = accounting.accountingRegionRows(REGIONS, nov);
    assert.ok(regions.homeBaseNames(REGIONS).includes(rows[0].region));
    assert.deepEqual(rows.map(({ region, ...r }) => r), [
      { hours: null, hoursPct: null, stops: 1, stopsPct: null },
      { hours: 2, hoursPct: 100, stops: 1, stopsPct: 100 },
    ]);
    assert.equal(rows[1].region, 'Kodiak Spine');
  });

  test('a total’s rows: away regions by hours, Other too, stop shares of the stops away from base', () => {
    const [dec] = accounting.accountingMonths(TZ, REGIONS, [
      flight(KODIAK, KATMAI, '2026-12-01 08:00', 3),
      flight(SPINE, KATMAI, '2026-12-02 08:00', 2),
      flight(KODIAK, AWAY, '2026-12-03 08:00', 1),
      flight(SPINE, KODIAK, '2026-12-04 08:00', 1),
    ]);
    assert.deepEqual(accounting.accountingRegionRows(REGIONS, dec), [
      { region: 'Kodiak', hours: null, hoursPct: null, stops: 1, stopsPct: null },
      { region: 'Katmai', hours: 4, hoursPct: 57, stops: 2, stopsPct: 67 },
      { region: 'Kodiak Spine', hours: 2, hoursPct: 29, stops: 0, stopsPct: null },
      { region: regions.OTHER_REGION, hours: 1, hoursPct: 14, stops: 1, stopsPct: 33 },
    ]);
  });

  test('a month of base-to-base flights shows, with no hours and its base’s stops', () => {
    const [jan] = accounting.accountingMonths(TZ, REGIONS, [flight(KODIAK, KODIAK, '2027-01-05 08:00', 1)]);
    assert.deepEqual([jan.key, jan.totalHours, jan.totalStops], ['2027-01', 0, 1]);
    assert.equal(accounting.accountingHoursLabel(jan.totalHours), '0.0 h');
    assert.deepEqual(accounting.accountingRegionRows(REGIONS, jan).map((r) => r.region), ['Kodiak']);
  });

  test('the months by the operator timezone’s month', () => {
    const late = [flight(KODIAK, KATMAI, '2026-10-31 23:30', 1), flight(KODIAK, SPINE, '2026-11-01 00:30', 1)];
    assert.deepEqual(accounting.accountingMonths(TZ, REGIONS, late).map((m) => m.key), ['2026-11', '2026-10']);
    assert.deepEqual(accounting.accountingMonths('Europe/Berlin', REGIONS, late).map((m) => [m.key, m.totalStops]), [['2026-11', 2]]);
  });

  test('the overall totals take completed flights; null with none', () => {
    assert.equal(accounting.accountingOverall(REGIONS, [{ ...flights[0], end_time: null }]), null);
    assert.equal(accounting.accountingOverall(REGIONS, []), null);
    const all = accounting.accountingOverall(REGIONS, [...flights, { ...flights[0], end_time: null }]);
    assert.deepEqual([all.totalHours, all.totalStops], [4, 3]);
  });

  test('hours: one decimal under 10', () => {
    assert.equal(accounting.accountingHoursLabel(0), '0.0 h');
    assert.equal(accounting.accountingHoursLabel(2.25), '2.3 h');
    assert.equal(accounting.accountingHoursLabel(9.94), '9.9 h');
    assert.equal(accounting.accountingHoursLabel(10), '10 h');
    assert.equal(accounting.accountingHoursLabel(12.6), '13 h');
  });
});

test('the page’s globals are core’s, the months in the operator timezone', () => {
  const flights = [flight(KODIAK, KATMAI, '2026-10-31 20:00', 2), flight(SPINE, KATMAI, '2026-11-01 08:00', 1)];
  const engine = loadEngine();
  assert.deepEqual(plain(engine.accountingMonthsIn(REGIONS, flights)), accounting.accountingMonths(TZ, REGIONS, flights));
  assert.deepEqual(plain(engine.accountingOverallIn(REGIONS, flights)), accounting.accountingOverall(REGIONS, flights));
  assert.equal(engine.accountingMonthLabel('2026-10'), 'October 2026');
  const [nov] = accounting.accountingMonths(TZ, REGIONS, flights);
  assert.deepEqual(plain(engine.accountingRegionRowsIn(REGIONS, nov)), accounting.accountingRegionRows(REGIONS, nov));
  assert.equal(engine.accountingHoursLabel(2.25), '2.3 h');
});
