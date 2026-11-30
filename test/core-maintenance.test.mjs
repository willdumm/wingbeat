// @wingbeat/core/maintenance, imported directly: flight hours, the estimated Hobbs and tach
// readings, calendar due dates (in the operator's timezone, whatever the device's) and
// each schedule item's status. This compliance logic had no tests before it moved to core.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore, plain, TZ } from './core.mjs';
import { loadEngine } from './harness.mjs';

const m = await importCore('maintenance');
const time = await importCore('time');
const at = (s) => time.tzLocalToEpoch(TZ, ...s.split(' '));
const NOW = at('2026-11-03 12:00');

describe('flightHours and estimatedMeter', () => {
  test('a flight’s hours run to its end, or for one in progress to its newest point', () => {
    assert.equal(m.flightHours({ start_time: 0, end_time: 5400 }), 1.5);
    assert.equal(m.flightHours({ start_time: 0, end_time: null, points: [{ t: 1800 }, { t: 3600 }, { t: 2000 }] }), 1);
    assert.equal(m.flightHours({ start_time: 100, end_time: null, points: [] }), 0);
  });

  test('the reading plus the tail’s hours flown since it, times the correction factor', () => {
    const recordedAt = at('2026-10-01 00:00');
    const flights = [
      { aircraft_tail: 'N1', start_time: recordedAt + 3600, end_time: recordedAt + 3 * 3600 },     // 2 h
      { aircraft_tail: 'N1', start_time: recordedAt, end_time: recordedAt + 3600 },                // 1 h, at the reading
      { aircraft_tail: 'N1', start_time: recordedAt - 3600, end_time: recordedAt },                // before it
      { aircraft_tail: 'N2', start_time: recordedAt + 3600, end_time: recordedAt + 7200 },         // another aircraft
    ];
    assert.equal(m.estimatedMeter(1000, recordedAt, 1.1, 'N1', flights), 1000 + 1.1 * 3);
    assert.equal(m.estimatedMeter(1000, recordedAt, null, 'N1', flights), 1003, 'an unset factor is 1');
    assert.equal(m.estimatedMeter(null, recordedAt, 1, 'N1', flights), null);
    assert.equal(m.estimatedMeter(1000, null, 1, 'N1', flights), null);
  });
});

describe('the aircraft page’s meter forms', () => {
  test('a reading is a number of 0 or more; a correction factor is 0.1–3.0', () => {
    assert.equal(m.meterReadingInput('1234.7'), 1234.7);
    assert.equal(m.meterReadingInput('0'), 0);
    assert.equal(m.meterReadingInput('-1'), null);
    assert.equal(m.meterReadingInput(''), null);
    assert.equal(m.meterReadingInput('abc'), null);
    assert.equal(m.meterReadingInput('1e999'), null, 'not finite');
    assert.equal(m.correctionFactorInput('1.05'), 1.05);
    assert.equal(m.correctionFactorInput('0.1'), 0.1);
    assert.equal(m.correctionFactorInput('3'), 3);
    assert.equal(m.correctionFactorInput('0.09'), null);
    assert.equal(m.correctionFactorInput('3.01'), null);
    assert.equal(m.correctionFactorInput(''), null);
  });

  test('a reading’s body: the meter’s time and when it was taken, and a correction factor if given', () => {
    assert.deepEqual(m.meterReadingRequest('hobbs', 1000, NOW), { hobbs_time: 1000, hobbs_recorded_at: NOW });
    assert.deepEqual(m.meterReadingRequest('tach', 900, NOW, 0.9), { tach_time: 900, tach_recorded_at: NOW, tach_correction: 0.9 });
    assert.deepEqual(m.correctionFactorRequest('hobbs', 1.05), { hobbs_correction: 1.05 });
    assert.equal(m.isMeter('tach'), true);
    assert.equal(m.isMeter('calendar'), false);
  });

  test('a new reading proposes the change over the hours flown since the last, from 2 hours on', () => {
    const recordedAt = at('2026-10-01 00:00');
    const flight = (hours, tail = 'N1') => ({ aircraft_tail: tail, start_time: recordedAt + 3600, end_time: recordedAt + 3600 + hours * 3600 });
    assert.deepEqual(m.correctionProposal(1000, recordedAt, 1005, 'N1', [flight(4), flight(9, 'N2')]),
      { factor: 1.25, flightHours: 4, unusual: false });
    assert.equal(m.correctionProposal(1000, recordedAt, 1003, 'N1', [flight(1.9)]), null, 'under 2 flight hours');
    assert.equal(m.correctionProposal(null, null, 1003, 'N1', [flight(4)]), null, 'no reading yet');
    // Unusual outside 0.5–1.5, its ends included in the usual range.
    assert.equal(m.correctionProposal(1000, recordedAt, 1001, 'N1', [flight(2)]).unusual, false);
    assert.equal(m.correctionProposal(1000, recordedAt, 1003, 'N1', [flight(2)]).unusual, false);
    assert.equal(m.correctionProposal(1000, recordedAt, 1000.9, 'N1', [flight(2)]).unusual, true);
    assert.equal(m.correctionProposal(1000, recordedAt, 1003.2, 'N1', [flight(2)]).unusual, true);
    assert.equal(m.correctionProposalText('tach', { factor: 1.25, flightHours: 4, unusual: false }, 1),
      'Based on your meter readings over the past 4.0 flight hours, the estimated correction factor for tach is 1.250 ' +
      '(currently 1.000). Update the correction factor?');
    assert.equal(m.CORRECTION_FACTOR_RANGE, 'Enter a value between 0.1 and 3.0');
    assert.equal(m.meterNotRecorded('hobbs'), 'Hobbs not recorded');
    assert.equal(m.meterHours(1234.66), '1234.7 hr');
    assert.equal(m.meterEstimateText(12), '~12.0 hr');
    assert.equal(m.meterEstimateText(null), 'N/A');
    // None outside what can be set: a reading below the last (a new meter), or one far above it.
    assert.equal(m.correctionProposal(1000, recordedAt, 990, 'N1', [flight(2)]), null);
    assert.equal(m.correctionProposal(1000, recordedAt, 1007, 'N1', [flight(2)]), null);
  });
});

describe('calendarDueDate', () => {
  test('the end of the last day of the month interval months after the operator month it was done in', () => {
    const due = m.calendarDueDate(TZ, at('2026-01-15 10:00'), 12);
    assert.deepEqual([due.year, due.month], [2027, 1]);
    assert.equal(due.at, at('2027-01-31 23:59') + 59);
    // Across a year end, to a short month.
    const feb = m.calendarDueDate(TZ, at('2026-11-30 12:00'), 3);
    assert.deepEqual([feb.year, feb.month, feb.at], [2027, 2, at('2027-02-28 23:59') + 59]);
  });

  test('done on the evening of Oct 31 in Alaska (Nov 1 in UTC and Europe): due at the end of October', () => {
    const done = at('2025-10-31 18:00');
    assert.equal(time.unixToTzDateStr('Europe/Berlin', done), '2025-11-01');
    const due = m.calendarDueDate(TZ, done, 12);
    assert.deepEqual([due.year, due.month], [2026, 10]);
    // The device's timezone used to decide it: the same record read in Berlin was due in November.
    const berlin = m.calendarDueDate('Europe/Berlin', done, 12);
    assert.deepEqual([berlin.year, berlin.month], [2026, 11]);
  });
});

describe('maintenanceStatus', () => {
  const meter = (type, interval, last) => ({ id: 'x', name: 'Item', schedule_type: type, interval_hours: interval, last_done_value: last });
  const cal = (months, lastDone) => ({ id: 'c', name: 'Annual', schedule_type: 'calendar', interval_months: months, last_done_at: lastDone });

  test('meter items: ok, due soon within 10% of the interval, overdue past it', () => {
    assert.deepEqual(m.maintenanceStatus(TZ, NOW, meter('hobbs', 50, 1000), 1030, null),
      { status: 'ok', remaining_hours: 20, due_label: 'Due in 20.0 hr' });
    assert.deepEqual(m.maintenanceStatus(TZ, NOW, meter('hobbs', 50, 1000), 1045, null),
      { status: 'due_soon', remaining_hours: 5, due_label: 'Due in 5.0 hr' });
    assert.deepEqual(m.maintenanceStatus(TZ, NOW, meter('tach', 100, 800), 0, 902.5),
      { status: 'overdue', remaining_hours: -2.5, due_label: 'Overdue 2.5 hr' });
    // No last service reading counts from zero.
    assert.equal(m.maintenanceStatus(TZ, NOW, meter('tach', 100, undefined), null, 95).status, 'due_soon');
  });

  test('a meter that isn’t recorded, and a calendar item with no service date', () => {
    assert.deepEqual(m.maintenanceStatus(TZ, NOW, meter('hobbs', 50, 0), null, 10),
      { status: 'timer_not_recorded', due_label: 'Hobbs not recorded' });
    assert.deepEqual(m.maintenanceStatus(TZ, NOW, meter('tach', 50, 0), 10, null),
      { status: 'timer_not_recorded', due_label: 'Tach not recorded' });
    assert.deepEqual(m.maintenanceStatus(TZ, NOW, cal(12, null), 0, 0),
      { status: 'timer_not_recorded', due_label: 'Last service date not set' });
  });

  test('calendar items: ok, due soon within 30 days, overdue in whole days', () => {
    const ok = m.maintenanceStatus(TZ, NOW, cal(12, at('2026-01-10 09:00')), null, null);
    assert.deepEqual([ok.status, ok.due_label], ['ok', 'Due Jan 2027']);
    const soon = m.maintenanceStatus(TZ, NOW, cal(12, at('2025-11-02 09:00')), null, null);
    assert.deepEqual([soon.status, soon.due_label], ['due_soon', 'Due Nov 2026']);
    assert.ok(Math.abs(soon.remaining_days - (at('2026-11-30 23:59') + 59 - NOW) / 86400) < 1e-9);
    const over = m.maintenanceStatus(TZ, NOW, cal(12, at('2025-10-31 18:00')), null, null);
    assert.deepEqual([over.status, over.due_label], ['overdue', 'Overdue 3 days']);
  });

  test('reads the clock only from now', () => {
    const realNow = Date.now;
    Date.now = () => { throw new Error('Date.now() read'); };
    try {
      const item = cal(12, at('2025-11-02 09:00'));
      assert.equal(m.maintenanceStatus(TZ, NOW, item, null, null).status, 'due_soon');
      assert.equal(m.maintenanceStatus(TZ, NOW + 40 * 86400, item, null, null).status, 'overdue');
    } finally {
      Date.now = realNow;
    }
  });
});

test('the page’s globals bind the operator timezone and the clock', () => {
  const engine = loadEngine({ now: '2026-11-03 12:00' });
  const item = { id: 'c', name: 'Annual', schedule_type: 'calendar', interval_months: 12, last_done_at: at('2025-10-31 18:00') };
  assert.deepEqual(plain(engine._maintenanceStatus(item, null, null)), m.maintenanceStatus(TZ, NOW, item, null, null));
  const flights = [{ aircraft_tail: 'N1', start_time: NOW - 7200, end_time: NOW - 3600 }];
  assert.equal(engine._estimatedMeter(10, NOW - 86400, 2, 'N1', flights), 12);
});

describe('the schedule item form', () => {
  const OIL = { id: 'a', name: 'Oil', schedule_type: 'hobbs', interval_hours: 50, last_done_value: 1200.5 };
  const ANNUAL = { id: 'b', name: 'Annual', schedule_type: 'calendar', interval_months: 12, last_done_at: at('2026-03-15 00:00') };

  test('fields: a new item’s, a meter item’s, a calendar item’s', () => {
    assert.deepEqual(plain(m.maintenanceItemFields(TZ)), { name: '', schedule_type: 'hobbs', interval: '', last_done: '' });
    assert.deepEqual(plain(m.maintenanceItemFields(TZ, OIL)), { name: 'Oil', schedule_type: 'hobbs', interval: '50', last_done: '1200.5' });
    assert.deepEqual(plain(m.maintenanceItemFields(TZ, ANNUAL)), { name: 'Annual', schedule_type: 'calendar', interval: '12', last_done: '2026-03-15' });
    assert.equal(m.maintenanceItemFields(TZ, { ...ANNUAL, last_done_at: null }).last_done, '');
  });

  test('problem: a name, an interval, a last reading that’s a number or blank', () => {
    const f = { name: 'Oil', schedule_type: 'tach', interval: '50', last_done: '' };
    assert.equal(m.maintenanceItemProblem(f), null);
    assert.equal(m.maintenanceItemProblem({ ...f, name: ' ' }), 'Enter a name for the maintenance item.');
    assert.equal(m.maintenanceItemProblem({ ...f, interval: '0' }), 'Enter a valid interval in hours.');
    assert.equal(m.maintenanceItemProblem({ ...f, interval: '' }), 'Enter a valid interval in hours.');
    assert.match(m.maintenanceItemProblem({ ...f, last_done: 'x' }), /as a number, or leave it blank/);
    assert.match(m.maintenanceItemProblem({ ...f, last_done: '-5' }), /as a number, or leave it blank/);
    assert.equal(m.maintenanceItemProblem({ ...f, last_done: '0' }), null);
    const cal = { name: 'Annual', schedule_type: 'calendar', interval: '0', last_done: '' };
    assert.equal(m.maintenanceItemProblem(cal), 'Enter a valid interval in months.');
    assert.equal(m.maintenanceItemProblem({ ...cal, interval: '12' }), null);
    assert.equal(m.maintenanceItemProblem({ ...cal, interval: '1.5' }), 'Enter a valid interval in months.');
  });

  test('the item keeps the base’s other fields, and a blank last done clears it', () => {
    const edited = m.maintenanceItem(TZ, { name: ' Oil change ', schedule_type: 'hobbs', interval: '25', last_done: '' }, { ...OIL, extra: 1 });
    assert.deepEqual(plain(edited), { id: 'a', name: 'Oil change', schedule_type: 'hobbs', interval_hours: 25, extra: 1 }, 'no last reading');
    const annual = m.maintenanceItem(TZ, { name: 'Annual', schedule_type: 'calendar', interval: '12', last_done: '2026-03-15' }, { id: 'b' });
    assert.equal(annual.last_done_at, ANNUAL.last_done_at);
    assert.equal(annual.interval_months, 12);
  });

  test('requests: an edit in place, an add at the end, a delete; the question', () => {
    const renamed = { ...OIL, name: 'Oil change' };
    assert.deepEqual(plain(m.maintenanceItemRequest([OIL, ANNUAL], renamed)).maintenance_schedule.map((it) => it.name), ['Oil change', 'Annual']);
    assert.deepEqual(plain(m.maintenanceItemRequest(null, OIL)).maintenance_schedule.map((it) => it.id), ['a']);
    assert.deepEqual(plain(m.maintenanceItemRequest([OIL], ANNUAL)).maintenance_schedule.map((it) => it.id), ['a', 'b']);
    assert.deepEqual(plain(m.maintenanceItemDeleteRequest([OIL, ANNUAL], 'a')).maintenance_schedule.map((it) => it.id), ['b']);
    assert.equal(m.maintenanceItemDeleteQuestion(OIL), 'Delete “Oil”?');
    assert.notEqual(m.maintenanceItemId(), m.maintenanceItemId());
    assert.deepEqual(m.MAINTENANCE_SCHEDULE_TYPES.map((t) => m.maintenanceBadge(t.value)), ['HOBBS', 'TACH', 'CAL']);
    assert.equal(m.maintenanceBadge('engine'), 'engine');
    assert.deepEqual(['ok', 'due_soon', 'overdue', 'timer_not_recorded'].map(m.maintenanceStatusTone),
      ['success-fg', 'warning-fg', 'danger-fg', 'text-muted']);
  });

  test('the page’s globals are core’s, in the operator’s timezone', () => {
    const engine = loadEngine({ settings: { timezone: TZ } });
    assert.equal(engine.maintenanceItemFields(ANNUAL).last_done, '2026-03-15');
    assert.equal(engine.maintenanceItemProblem({ name: '', schedule_type: 'hobbs', interval: '1', last_done: '' }), 'Enter a name for the maintenance item.');
  });
});
