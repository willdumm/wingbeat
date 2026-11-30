// @wingbeat/core/flight-list, imported directly: which days the flight list shows open (the
// dashboard's sidebar and the app's Flights tab). The newest two open the first time the
// list shows them, then only the user opens or closes a day; every day is open while
// filtered.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore } from './core.mjs';

const fl = await importCore('flight-list');

const openOf = (days) => [...days.open].sort();

describe('openDaysShown', () => {
  test('the newest two days open the first time the list shows them', () => {
    const days = fl.openDaysShown(fl.NO_OPEN_DAYS, ['2026-07-03', '2026-07-02', '2026-07-01']);
    assert.deepEqual(openOf(days), ['2026-07-02', '2026-07-03']);
    assert.deepEqual([...days.seen].sort(), ['2026-07-01', '2026-07-02', '2026-07-03']);
  });

  test('a day the user closed stays closed, and only a new day opens by itself', () => {
    let days = fl.openDaysShown(fl.NO_OPEN_DAYS, ['2026-07-03', '2026-07-02', '2026-07-01']);
    days = fl.openDaysWith(days, '2026-07-03', false);
    days = fl.openDaysShown(days, ['2026-07-04', '2026-07-03', '2026-07-02', '2026-07-01']);
    assert.deepEqual(openOf(days), ['2026-07-02', '2026-07-04']);
  });

  test('a day seen before, further down, doesn’t open when it becomes one of the newest two', () => {
    let days = fl.openDaysShown(fl.NO_OPEN_DAYS, ['2026-07-03', '2026-07-02', '2026-07-01']);
    days = fl.openDaysWith(days, '2026-07-02', false);
    days = fl.openDaysShown(days, ['2026-07-02', '2026-07-01']);
    assert.deepEqual(openOf(days), ['2026-07-03']);
  });

  test('no new day returns the same state, so a caller can tell nothing changed', () => {
    const days = fl.openDaysShown(fl.NO_OPEN_DAYS, ['2026-07-02', '2026-07-01']);
    assert.equal(fl.openDaysShown(days, ['2026-07-01']), days);
    assert.equal(fl.openDaysShown(fl.NO_OPEN_DAYS, []), fl.NO_OPEN_DAYS);
  });
});

describe('openDaysWith', () => {
  test('opens and closes a day, returning the same state when it already is', () => {
    const days = fl.openDaysWith(fl.NO_OPEN_DAYS, '2026-07-01', true);
    assert.deepEqual(openOf(days), ['2026-07-01']);
    assert.equal(fl.openDaysWith(days, '2026-07-01', true), days);
    assert.deepEqual(openOf(fl.openDaysWith(days, '2026-07-01', false)), []);
    assert.deepEqual(openOf(fl.NO_OPEN_DAYS), [], 'NO_OPEN_DAYS is left as it was');
  });
});

describe('isDayOpen', () => {
  test('an open day, or every day while filtered', () => {
    const days = fl.openDaysWith(fl.NO_OPEN_DAYS, '2026-07-01', true);
    assert.equal(fl.isDayOpen(days, '2026-07-01', false), true);
    assert.equal(fl.isDayOpen(days, '2026-07-02', false), false);
    assert.equal(fl.isDayOpen(days, '2026-07-02', true), true);
  });
});
