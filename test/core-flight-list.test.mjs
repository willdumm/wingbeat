// @wingbeat/core/flight-list, imported directly: what the flight list shows open (the
// dashboard's sidebar and the app's Flights tab). Flights are grouped by month, then day. The
// newest month opens the first time the list shows it, older ones start closed; an open
// month's days are open unless the user closed one; everything is open while filtered.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore } from './core.mjs';

const fl = await importCore('flight-list');

const monthsOf = (s) => [...s.months].sort();

describe('withMonthsShown', () => {
  test('the newest month opens the first time the list shows it; older ones start closed', () => {
    const s = fl.withMonthsShown(fl.NOTHING_OPEN, ['2026-07', '2026-06', '2026-05']);
    assert.deepEqual(monthsOf(s), ['2026-07']);
    assert.deepEqual([...s.seen].sort(), ['2026-05', '2026-06', '2026-07']);
  });

  test('a new month opens by itself; the one the user left open stays open, a closed one closed', () => {
    let s = fl.withMonthsShown(fl.NOTHING_OPEN, ['2026-07', '2026-06']);
    s = fl.withMonthsShown(s, ['2026-08', '2026-07', '2026-06']);
    assert.deepEqual(monthsOf(s), ['2026-07', '2026-08']);
    s = fl.withMonthOpen(s, '2026-08', false);
    assert.deepEqual(monthsOf(fl.withMonthsShown(s, ['2026-08', '2026-07'])), ['2026-07']);
  });

  test('a month seen before, further down, doesn’t open when it becomes the newest', () => {
    let s = fl.withMonthsShown(fl.NOTHING_OPEN, ['2026-07', '2026-06']);
    s = fl.withMonthsShown(s, ['2026-06']);
    assert.deepEqual(monthsOf(s), ['2026-07']);
  });

  test('no new month returns the same state, so a caller can tell nothing changed', () => {
    const s = fl.withMonthsShown(fl.NOTHING_OPEN, ['2026-07', '2026-06']);
    assert.equal(fl.withMonthsShown(s, ['2026-06']), s);
    assert.equal(fl.withMonthsShown(fl.NOTHING_OPEN, []), fl.NOTHING_OPEN);
  });
});

describe('withMonthOpen and withDayOpen', () => {
  test('open and close, returning the same state when it already is', () => {
    const s = fl.withMonthOpen(fl.NOTHING_OPEN, '2026-07', true);
    assert.deepEqual(monthsOf(s), ['2026-07']);
    assert.equal(fl.withMonthOpen(s, '2026-07', true), s);
    assert.deepEqual(monthsOf(fl.withMonthOpen(s, '2026-07', false)), []);
    const closed = fl.withDayOpen(s, '2026-07-03', false);
    assert.equal(fl.isDayOpen(closed, '2026-07-03', false), false);
    assert.equal(fl.withDayOpen(closed, '2026-07-03', false), closed);
    assert.equal(fl.isDayOpen(fl.withDayOpen(closed, '2026-07-03', true), '2026-07-03', false), true);
    assert.deepEqual(monthsOf(fl.NOTHING_OPEN), [], 'NOTHING_OPEN is left as it was');
  });

  test('withDayShown opens the day and its month', () => {
    let s = fl.withDayOpen(fl.NOTHING_OPEN, '2026-06-03', false);
    s = fl.withDayShown(s, '2026-06-03');
    assert.equal(fl.isMonthOpen(s, '2026-06', false), true);
    assert.equal(fl.isDayOpen(s, '2026-06-03', false), true);
    assert.equal(fl.withDayShown(s, '2026-06-03'), s);
  });
});

describe('isMonthOpen and isDayOpen', () => {
  test('a day is open unless closed; while filtered, every month and day is', () => {
    const s = fl.withDayOpen(fl.withMonthOpen(fl.NOTHING_OPEN, '2026-07', true), '2026-07-01', false);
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
