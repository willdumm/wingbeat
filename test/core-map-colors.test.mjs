// @wingbeat/core/map-style's map colors (Settings → Appearance's per-basemap corrections),
// imported directly, and the web's storage of them in localStorage (map-controls.ts) in the
// script engine.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { importCore, plain } from './core.mjs';
import { loadEngine } from './harness.mjs';

const x = await importCore('map-style');
const DEFAULT = { sat: 100, con: 100, bri: 100 };

describe('parseMapColors', () => {
  test('nothing, or not an object: no corrections', () => {
    for (const stored of [undefined, null, 'x', [], 3]) assert.deepEqual(x.parseMapColors(stored), {});
  });

  test('each basemap’s channels that are numbers, clamped to 0–200; the rest default', () => {
    assert.deepEqual(x.parseMapColors({ a: { sat: 50, con: 'x', bri: 400 }, b: { con: -5 }, c: null }), {
      a: { sat: 50, con: 100, bri: 200 },
      b: { sat: 100, con: 0, bri: 100 },
    });
  });
});

describe('mapColorOf and withMapColor', () => {
  test('a basemap never adjusted has the default, or the one given', () => {
    assert.deepEqual(x.mapColorOf({}, 'a'), DEFAULT);
    assert.deepEqual(x.mapColorOf({}, 'a', { sat: 80, con: 100, bri: 100 }), { sat: 80, con: 100, bri: 100 });
    assert.deepEqual(x.mapColorOf({ a: { sat: 10, con: 20, bri: 30 } }, 'a', DEFAULT), { sat: 10, con: 20, bri: 30 });
  });

  test('a change keeps the other channels and basemaps, clamps, and leaves the input alone', () => {
    const all = { b: { sat: 10, con: 20, bri: 30 } };
    assert.deepEqual(x.withMapColor(all, 'a', { con: 250 }), { b: all.b, a: { sat: 100, con: 200, bri: 100 } });
    assert.deepEqual(x.withMapColor(all, 'b', { bri: 55 }), { b: { sat: 10, con: 20, bri: 55 } });
    assert.deepEqual(all, { b: { sat: 10, con: 20, bri: 30 } });
    assert.deepEqual(x.withMapColor({}, 'a', { sat: 90 }, { sat: 50, con: 60, bri: 70 }), { a: { sat: 90, con: 60, bri: 70 } });
  });

  test('a reset stores the default (so the web’s older setting no longer shows through)', () => {
    assert.deepEqual(x.withMapColor({ a: { sat: 10, con: 20, bri: 30 } }, 'a', x.MAP_COLOR_DEFAULT), { a: DEFAULT });
  });

  test('a basemap id is only ever its own entry, not an object’s built-in', () => {
    assert.deepEqual(x.mapColorOf({}, 'constructor'), DEFAULT);
    assert.deepEqual(x.mapColorOf({}, 'toString'), DEFAULT);
    const parsed = x.parseMapColors(JSON.parse('{"__proto__": {"sat": 50}, "a": {"sat": 60}}'));
    assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
    assert.deepEqual(Object.keys(parsed), ['a']);
  });
});

test('Map colors lists the raster basemaps, and shows a value as a percent', () => {
  const basemaps = x.availableBasemaps({
    basemaps: [{ id: 'osm', label: 'OSM', url: 'https://t/{z}/{x}/{y}.png', attribution: '', maxZoom: 19 }],
    vector_basemaps: [{ id: 'alaska', label: 'Alaska', url: 'https://t/a.pmtiles', attribution: '', maxZoom: 15 }],
  });
  assert.deepEqual(x.colorCorrectedBasemaps(basemaps).map((b) => b.id), ['osm']);
  assert.equal(x.mapColorPercent(105), '105%');
  const colors = { osm: { sat: 50, con: 100, bri: 100 }, alaska: { sat: 10, con: 10, bri: 10 } };
  assert.deepEqual(x.basemapColor(basemaps.find((b) => b.id === 'osm'), colors), colors.osm);
  assert.equal(x.basemapColor(basemaps.find((b) => b.id === 'alaska'), colors), undefined);
  assert.equal(x.basemapColor(null, colors), undefined);
  assert.match(x.mapColorsAbout('Map Content'), /under Map Content\.$/);
});

describe('the web’s map colors in localStorage', () => {
  const engine = () => {
    const e = loadEngine();
    vm.runInContext('var restyles = 0; function _ftRestyleAll() { restyles++; }', e.context);
    return e;
  };

  test('a change is stored per basemap, through core, and restyles the maps', () => {
    const e = engine();
    assert.deepEqual(plain(e._ftLayerColor('osm')), DEFAULT);
    assert.deepEqual(plain(e._ftSetLayerColor('osm', { sat: 300 })), { sat: 200, con: 100, bri: 100 });
    assert.deepEqual(JSON.parse(e.storage.get('ft_map_layer_colors')), { osm: { sat: 200, con: 100, bri: 100 } });
    assert.deepEqual(plain(e._ftLayerColor('osm')), { sat: 200, con: 100, bri: 100 });
    assert.equal(vm.runInContext('restyles', e.context), 1);
  });

  test('the old global setting is what an unadjusted "map" layer shows, and a change starts from it', () => {
    const e = engine();
    e.storage.set('ft_map_color_sat', '60');
    e.storage.set('ft_map_color_bri', 'x');
    assert.deepEqual(plain(e._ftLayerColor('map')), { sat: 60, con: 100, bri: 100 });
    assert.deepEqual(plain(e._ftLayerColor('osm')), DEFAULT);
    e._ftSetLayerColor('map', { con: 120 });
    assert.deepEqual(plain(e._ftLayerColor('map')), { sat: 60, con: 120, bri: 100 });
  });

  test('unreadable storage reads as no corrections', () => {
    const e = engine();
    e.storage.set('ft_map_layer_colors', '{not json');
    assert.deepEqual(plain(e._ftLayerColor('osm')), DEFAULT);
  });
});
