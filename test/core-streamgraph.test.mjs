// @wingbeat/core/streamgraph, imported directly: the stream graph's colors, its model (the
// regions it stacks and each bucket's stack, up to now) and its geometry in a plot
// rectangle. The timezone, the regions and now are parameters; the page's globals bind the
// timezone and the clock (checked through the shipped bundle at the end).

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore, plain, TZ } from './core.mjs';
import { loadEngine } from './harness.mjs';
import { REGIONS, KODIAK, SPINE, KATMAI, AWAY } from './regions-fixture.mjs';

const sg = await importCore('streamgraph');
const time = await importCore('time');

const at = (s) => time.tzLocalToEpoch(TZ, ...s.split(' '));
const flight = (a, b, start, hours) => ({
  start_time: at(start), end_time: at(start) + hours * 3600,
  start_lat: a[0], start_lon: a[1], end_lat: b[0], end_lon: b[1],
});
const TIME = { mode: 'time', normalized: false, interval: 'auto', showHomeBase: true };
const RECT = { left: 0, top: 0, width: 200, height: 100 };

// Two operator days: Katmai 2 h, then Katmai and Kodiak Spine half an hour each.
const NOW = at('2026-11-03 12:00');
const FLIGHTS = [flight(KODIAK, KATMAI, '2026-11-02 09:00', 2), flight(SPINE, KATMAI, '2026-11-03 08:00', 1)];

describe('streamColors', () => {
  test('home bases from the pink palette, the others from the main one, each in name order', () => {
    assert.deepEqual(sg.streamColors(REGIONS), {
      Homer: sg.STREAM_HOME_PALETTE[0], Kodiak: sg.STREAM_HOME_PALETTE[1],
      Katmai: sg.STREAM_PALETTE[0], 'Kodiak Spine': sg.STREAM_PALETTE[1],
    });
    assert.deepEqual(sg.streamColors(null), {});
  });

  test('the home base toggle’s label: the base, “Home bases”, or none', () => {
    assert.equal(sg.streamHomeBaseLabel(REGIONS), 'Home bases');
    assert.equal(sg.streamHomeBaseLabel({ features: REGIONS.features.slice(0, 2) }), 'Kodiak');
    assert.equal(sg.streamHomeBaseLabel({ features: [REGIONS.features[0]] }), null);
    assert.equal(sg.streamHomeBaseLabel(null), null);
  });
});

describe('streamGraph', () => {
  test('the regions largest first, and each bucket’s stack', () => {
    const model = sg.streamGraph(TZ, REGIONS, FLIGHTS, NOW, TIME);
    assert.deepEqual(model.buckets.map((b) => b.label), ['Nov 2', 'Nov 3']);
    assert.deepEqual(model.series, [
      { name: 'Katmai', color: sg.STREAM_PALETTE[0] }, { name: 'Kodiak Spine', color: sg.STREAM_PALETTE[1] },
    ]);
    assert.deepEqual(model.stacks, [
      { items: [{ lo: 0, hi: 2, v: 2 }, { lo: 2, hi: 2, v: 0 }], total: 2 },
      { items: [{ lo: 0, hi: 0.5, v: 0.5 }, { lo: 0.5, hi: 1, v: 0.5 }], total: 1 },
    ]);
    assert.equal(model.maxTotal, 2);
  });

  test('the interval: auto by the range, or as chosen', () => {
    assert.equal(sg.streamGraph(TZ, REGIONS, FLIGHTS, NOW, { ...TIME, interval: 'month' }).buckets.length, 1);
  });

  test('home bases only with showHomeBase; Other never', () => {
    const stops = { ...TIME, mode: 'stops' };
    const flights = [flight(KATMAI, KODIAK, '2026-11-02 09:00', 1), flight(KODIAK, AWAY, '2026-11-02 12:00', 1)];
    assert.deepEqual(sg.streamGraph(TZ, REGIONS, flights, NOW, stops).series.map((s) => s.name), ['Kodiak']);
    assert.deepEqual(sg.streamGraph(TZ, REGIONS, flights, NOW, { ...stops, showHomeBase: false }), { empty: 'No data in selected range' });
  });

  test('nothing to draw, and why', () => {
    assert.deepEqual(sg.streamGraph(TZ, REGIONS, [], NOW, TIME), { empty: 'No flight data' });
    assert.deepEqual(sg.streamGraph(TZ, REGIONS, FLIGHTS, at('2026-11-02 09:00'), TIME), { empty: 'Invalid date range' });
  });
});

describe('geometry', () => {
  const model = sg.streamGraph(TZ, REGIONS, FLIGHTS, NOW, TIME);

  test('a band per series, its upper edge forward and its lower edge back, held flat to the edges', () => {
    const [katmai, spine] = sg.streamBandPaths(model, false, RECT);
    assert.equal(katmai.length, 1);
    // Katmai's top: 2 of 2 (y 0) over the first bucket, 0.5 (y 75) over the second.
    assert.ok(katmai[0].startsWith('M0.0 0.0 C'), katmai[0]);
    assert.ok(katmai[0].includes(' 50.0 0.0 C') && katmai[0].includes(' 150.0 75.0 C') && katmai[0].includes(' 200.0 75.0 L200.0 100.0 C'), katmai[0]);
    assert.ok(katmai[0].endsWith(' 0.0 100.0 Z'), katmai[0]);
    // Kodiak Spine's bottom is Katmai's top, traced back.
    const forward = katmai[0].slice(1, katmai[0].indexOf(' L')).split(' C').map((c) => c.trim().split(' ').map(Number));
    const back = spine[0].slice(spine[0].indexOf(' L') + 2, -2).split(' C').map((c) => c.trim().split(' ').map(Number));
    assert.deepEqual(back[0], forward.at(-1).slice(-2));
    assert.deepEqual(back.slice(1).map((c) => c.slice(-2)), [...forward.slice(0, -1).map((c) => c.slice(-2))].reverse());
  });

  test('normalized, a band splits at an empty bucket', () => {
    const flights = [flight(SPINE, KATMAI, '2026-11-01 09:00', 1), flight(SPINE, KATMAI, '2026-11-03 08:00', 1)];
    const gappy = sg.streamGraph(TZ, REGIONS, flights, NOW, TIME);
    assert.equal(gappy.stacks[1].total, 0);
    assert.deepEqual(sg.streamBandPaths(gappy, true, RECT).map((p) => p.length), [2, 2]);
    assert.deepEqual(sg.streamBandPaths(gappy, false, RECT).map((p) => p.length), [1, 1]);
  });

  test('the value axis: up to 5 steps at least 35 apart, in hours, % or stops', () => {
    assert.deepEqual(sg.streamYTicks(model, TIME, RECT), [{ at: 100, label: '0.0h' }, { at: 50, label: '1.0h' }, { at: 0, label: '2.0h' }]);
    assert.deepEqual(sg.streamYTicks(model, { ...TIME, normalized: true }, RECT).map((t) => t.label), ['0%', '50%', '100%']);
    assert.deepEqual(sg.streamYTicks({ ...model, maxTotal: 20 }, { ...TIME, mode: 'stops' }, RECT).map((t) => t.label), ['0', '10', '20']);
    assert.deepEqual(sg.streamYTicks({ ...model, maxTotal: 20 }, TIME, RECT).map((t) => t.label), ['0.0h', '10h', '20h']);
    assert.equal(sg.streamYTicks(model, TIME, { ...RECT, height: 400 }).length, 6);
    assert.equal(sg.streamYTicks(model, TIME, { ...RECT, height: 20 }).length, 2);
  });

  test('the time axis: every nth bucket, at least 55 apart', () => {
    assert.deepEqual(sg.streamXTicks(model, RECT), [{ at: 50, label: 'Nov 2' }, { at: 150, label: 'Nov 3' }]);
    assert.deepEqual(sg.streamXTicks(model, { ...RECT, width: 60 }).map((t) => t.label), ['Nov 2', 'Nov 3']);
    const month = sg.streamGraph(TZ, REGIONS, FLIGHTS, at('2026-11-30 12:00'), { ...TIME, interval: 'day' });
    assert.deepEqual(sg.streamXTicks(month, RECT).map((t) => t.label), ['Nov 2', 'Nov 12', 'Nov 22']);
  });

  test('the bucket under x, its column, and its values largest first', () => {
    assert.deepEqual([-1, 0, 99, 120, 200, 201].map((x) => sg.streamBucketAt(model, RECT, x)), [null, 0, 0, 1, 1, null]);
    assert.deepEqual(sg.streamBucketSpan(model, RECT, 1), { left: 100, width: 100 });
    assert.deepEqual(sg.streamBucketValues(model, 0, TIME),
      { label: 'Nov 2', values: [{ name: 'Katmai', color: sg.STREAM_PALETTE[0], value: '2.0 h' }] });
    assert.deepEqual(sg.streamBucketValues(model, 1, { ...TIME, normalized: true }).values.map((v) => v.value), ['50.0%', '50.0%']);
  });

  test('a value’s label', () => {
    assert.deepEqual([1.5, 12.4].map((v) => sg.streamValueLabel(v, 20, TIME)), ['1.5 h', '12 h']);
    assert.equal(sg.streamValueLabel(3, 4, { ...TIME, mode: 'stops' }), '3');
    assert.equal(sg.streamValueLabel(1, 8, { ...TIME, normalized: true }), '12.5%');
  });
});

test('reads the clock only from its parameters, and the page’s globals bind the timezone and now', () => {
  const realNow = Date.now;
  Date.now = () => { throw new Error('Date.now() read'); };
  let model;
  try {
    model = sg.streamGraph(TZ, REGIONS, FLIGHTS, NOW, TIME);
  } finally {
    Date.now = realNow;
  }
  const engine = loadEngine({ now: '2026-11-03 12:00' });
  assert.deepEqual(plain(engine.streamGraphIn(REGIONS, FLIGHTS, TIME)), plain(model));
  assert.equal(engine.streamHomeBaseLabel(REGIONS), 'Home bases');
  assert.deepEqual(plain(engine.streamBandPaths(model, false, RECT)), sg.streamBandPaths(model, false, RECT));
});
