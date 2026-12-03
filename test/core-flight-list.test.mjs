// @wingbeat/core/flight-list, imported directly: what the flight list shows open (the
// dashboard's sidebar and the app's Flights tab). Flights are grouped by month, then day. The
// newest three days and their months open the first time the list shows them, the rest start
// closed; everything is open while filtered.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore } from './core.mjs';

const fl = await importCore('flight-list');

const monthsOf = (s) => [...s.months].sort();
const daysOf = (s) => [...s.days].sort();

describe('withDaysShown', () => {
  test('the newest three days and their months open the first time the list shows them', () => {
    const s = fl.withDaysShown(fl.NOTHING_OPEN, ['2026-07-02', '2026-07-01', '2026-06-30', '2026-06-29', '2026-05-01']);
    assert.deepEqual(daysOf(s), ['2026-06-30', '2026-07-01', '2026-07-02']);
    assert.deepEqual(monthsOf(s), ['2026-06', '2026-07']);
    assert.deepEqual([...s.seenMonths].sort(), ['2026-05', '2026-06', '2026-07']);
    assert.equal(fl.isDayOpen(s, '2026-06-29', false), false);
  });

  test('a new day opens by itself; what the user closed stays closed', () => {
    let s = fl.withDaysShown(fl.NOTHING_OPEN, ['2026-07-03', '2026-07-02', '2026-07-01', '2026-06-30']);
    s = fl.withDayOpen(s, '2026-07-03', false);
    s = fl.withMonthOpen(s, '2026-07', false);
    s = fl.withDaysShown(s, ['2026-07-04', '2026-07-03', '2026-07-02', '2026-07-01', '2026-06-30']);
    assert.deepEqual(daysOf(s), ['2026-07-01', '2026-07-02', '2026-07-04']);
    assert.deepEqual(monthsOf(s), [], 'July was seen, so it stays closed');
    s = fl.withDaysShown(s, ['2026-08-01', '2026-07-04']);
    assert.deepEqual(monthsOf(s), ['2026-08']);
  });

  test('a day seen before, further down, doesn’t open when it becomes one of the newest', () => {
    let s = fl.withDaysShown(fl.NOTHING_OPEN, ['2026-07-04', '2026-07-03', '2026-07-02', '2026-07-01']);
    s = fl.withDaysShown(s, ['2026-07-01']);
    assert.deepEqual(daysOf(s), ['2026-07-02', '2026-07-03', '2026-07-04']);
  });

  test('no new day returns the same state, so a caller can tell nothing changed', () => {
    const s = fl.withDaysShown(fl.NOTHING_OPEN, ['2026-07-02', '2026-07-01']);
    assert.equal(fl.withDaysShown(s, ['2026-07-01']), s);
    assert.equal(fl.withDaysShown(fl.NOTHING_OPEN, []), fl.NOTHING_OPEN);
  });
});

describe('withMonthOpen and withDayOpen', () => {
  test('open and close, returning the same state when it already is', () => {
    const s = fl.withMonthOpen(fl.NOTHING_OPEN, '2026-07', true);
    assert.deepEqual(monthsOf(s), ['2026-07']);
    assert.equal(fl.withMonthOpen(s, '2026-07', true), s);
    assert.deepEqual(monthsOf(fl.withMonthOpen(s, '2026-07', false)), []);
    const opened = fl.withDayOpen(s, '2026-07-03', true);
    assert.equal(fl.isDayOpen(opened, '2026-07-03', false), true);
    assert.equal(fl.withDayOpen(opened, '2026-07-03', true), opened);
    assert.equal(fl.isDayOpen(fl.withDayOpen(opened, '2026-07-03', false), '2026-07-03', false), false);
    assert.deepEqual(monthsOf(fl.NOTHING_OPEN), [], 'NOTHING_OPEN is left as it was');
  });

  test('withDayShown opens the day and its month', () => {
    const s = fl.withDayShown(fl.NOTHING_OPEN, '2026-06-03');
    assert.equal(fl.isMonthOpen(s, '2026-06', false), true);
    assert.equal(fl.isDayOpen(s, '2026-06-03', false), true);
    assert.equal(fl.withDayShown(s, '2026-06-03'), s);
  });
});

describe('isMonthOpen and isDayOpen', () => {
  test('an open month or day; while filtered, every month and day is', () => {
    const s = fl.withDayOpen(fl.withMonthOpen(fl.NOTHING_OPEN, '2026-07', true), '2026-07-02', true);
    assert.equal(fl.isMonthOpen(s, '2026-07', false), true);
    assert.equal(fl.isMonthOpen(s, '2026-06', false), false);
    assert.equal(fl.isMonthOpen(s, '2026-06', true), true);
    assert.equal(fl.isDayOpen(s, '2026-07-02', false), true);
    assert.equal(fl.isDayOpen(s, '2026-07-01', false), false);
    assert.equal(fl.isDayOpen(s, '2026-07-01', true), true);
  });
});

describe('month headings', () => {
  test('monthKeyOf, monthTitle, and monthSummary with the completed flights’ hours', () => {
    assert.equal(fl.monthKeyOf('2026-07-03'), '2026-07');
    assert.equal(fl.monthTitle('2026-07'), 'July 2026');
    assert.equal(fl.monthSummary([{ start_time: 0, end_time: 3600 }, { start_time: 7200, end_time: 9000 }, { start_time: 9999 }]), '3 flights · 1.5 hr');
    assert.equal(fl.monthSummary([{ start_time: 0, end_time: null }]), '1 flight');
  });
});
