// @wingbeat/core/region-editor, imported directly: the regions map editor's model (the web's
// and the app's), its shared vertices, and the writes its Save sends.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore, plain } from './core.mjs';
import { loadEngine } from './harness.mjs';
import { box } from './regions-fixture.mjs';

const editor = await importCore('region-editor');
const { MAP_EDITOR_SELECTED } = await importCore('map-layers');
const { RegionTopology } = editor;

const feature = (id, Name, ring, type = 'Polygon') =>
  ({ type: 'Feature', properties: { id, Name }, geometry: { type, coordinates: type === 'Polygon' ? [ring] : [[ring]] } });
// Two boxes sharing the edge at lon -152 (its corners p1 and p2), and a MultiPolygon.
const WEST = box(-153, 57, -152, 58);
const EAST = box(-152, 57, -151, 58);
const load = () => new RegionTopology([
  feature(1, 'West', WEST),
  feature(2, 'East (Base)', EAST),
  feature(3, 'Islands', box(-150, 57, -149, 58), 'MultiPolygon'),
]);
const lids = (t) => Object.fromEntries(t.regions.map((r) => [r.name, r.lid]));
const at = (t, pid) => plain(t.points.get(pid));
/** The vertex at [lon, lat]. */
const pidAt = (t, lon, lat) => [...t.points].find(([, p]) => p.lon === lon && p.lat === lat)[0];

describe('loading', () => {
  test('a corner two regions have is one vertex, shared', () => {
    const t = load();
    const { West, 'East (Base)': East } = lids(t);
    assert.equal(t.points.size, 6);
    const shared = pidAt(t, -152, 57);
    assert.ok(t.region(West).ring.includes(shared) && t.region(East).ring.includes(shared));
    assert.equal(t.isShared(shared), true);
    assert.equal(t.isShared(pidAt(t, -153, 57)), false);
    assert.equal(t.hasShared(West), true);
    assert.equal(t.dirty.size, 0);
  });

  test('a Polygon with holes is kept but not editable (a save would drop the holes)', () => {
    const t = new RegionTopology([{ type: 'Feature', properties: { id: 4, Name: 'Lake' },
      geometry: { type: 'Polygon', coordinates: [box(-150, 57, -149, 58), box(-149.6, 57.4, -149.4, 57.6)] } }]);
    assert.equal(t.regions[0].ring, null);
    assert.equal(editor.regionDetail(t.regions[0]), 'Polygon with holes');
    assert.equal(t.points.size, 0);
  });

  test('a ring of fewer than 3 distinct corners is kept but not editable', () => {
    const t = new RegionTopology([{ type: 'Feature', properties: { id: 5, Name: 'Sliver' },
      geometry: { type: 'Polygon', coordinates: [[[-150, 57], [-150, 57], [-149, 58], [-150, 57]]] } }]);
    assert.equal(t.regions[0].ring, null);
    assert.equal(editor.regionDetail(t.regions[0]), 'Fewer than 3 corners');
    assert.equal(t.points.size, 0);
  });

  test('a region after one with too few corners, at one of its places, loads on its own', () => {
    const t = new RegionTopology([
      { type: 'Feature', properties: { id: 5, Name: 'Sliver' },
        geometry: { type: 'Polygon', coordinates: [[[-150, 57], [-150, 57], [-149, 58], [-150, 57]]] } },
      { type: 'Feature', properties: { id: 6, Name: 'Box' }, geometry: { type: 'Polygon', coordinates: [box(-150, 57, -149, 58)] } },
    ]);
    assert.equal(t.regions[0].ring, null);
    assert.equal(t.regions[1].ring.length, 4);
    assert.ok(t.regions[1].ring.every((pid) => !t.isShared(pid)));
  });

  test('a corner repeated in a row is one vertex', () => {
    const [a, b, c, d, closing] = box(-150, 57, -149, 58);
    const t = new RegionTopology([feature(5, 'Twice', [a, b, b, c, d, closing])]);
    assert.equal(t.regions[0].ring.length, 4);
  });

  test('a MultiPolygon is kept, with no ring, and no shape', () => {
    const t = load();
    const islands = t.region(lids(t).Islands);
    assert.equal(islands.ring, null);
    assert.equal(islands.dbId, 3);
    assert.equal(t.shapes(null, '#00f').length, 2);
  });

  test('polygon closes the ring as it was', () => {
    const t = load();
    assert.deepEqual(plain(t.polygon(lids(t).West)), { type: 'Polygon', coordinates: [WEST] });
  });
});

describe('the map', () => {
  test('shapes: the selected one highlighted, drawn last', () => {
    const t = load();
    const { West } = lids(t);
    const shapes = plain(t.shapes(West, '#00f'));
    assert.deepEqual(shapes.map((s) => s.properties), [
      { lid: lids(t)['East (Base)'], color: '#00f', width: 1.5 },
      { lid: West, color: MAP_EDITOR_SELECTED, width: 2.5 },
    ]);
  });

  test('regionAt: the selected one first, where they overlap', () => {
    const t = new RegionTopology([feature(1, 'Big', box(-153, 57, -151, 58)), feature(2, 'Small', box(-152.5, 57.2, -152, 57.6))]);
    const { Big, Small } = lids(t);
    assert.equal(t.regionAt(57.4, -152.2), Big);
    assert.equal(t.regionAt(57.4, -152.2, Small), Small);
    assert.equal(t.regionAt(57.9, -151.5, Small), Big);
    assert.equal(t.regionAt(60, -152), null);
  });

  test('nearestPoint: within reach, by the distance given, skipping one', () => {
    const t = load();
    const target = pidAt(t, -152, 57);
    // Degrees as pixels.
    const from = (lon, lat) => (p) => Math.hypot(p.lon - lon, p.lat - lat);
    assert.equal(t.nearestPoint(from(-152.1, 57.1), 0.5), target);
    assert.equal(t.nearestPoint(from(-152.1, 57.1), 0.1), null);
    assert.notEqual(t.nearestPoint(from(-152, 57), 2, target), target);
    assert.equal(t.nearestPoint(from(-152, 57), 2, null, [pidAt(t, -153, 58)]), pidAt(t, -153, 58));
    assert.equal(t.nearestPoint(from(-152, 56), 1), target, 'reach is inclusive');
    const twin = t.addPoint(57, -152);
    assert.equal(t.nearestPoint(from(-152, 57), 1, null, [target, twin]), target, 'the first of equally near ones');
  });

  test('edgeMidpoint', () => {
    const t = load();
    assert.deepEqual(plain(t.edgeMidpoint(lids(t).West, 0)), { lat: 57, lon: -152.5 });
  });
});

describe('editing', () => {
  test('a shared vertex moves both regions, and changes both', () => {
    const t = load();
    const pid = pidAt(t, -152, 57);
    t.moveVertex(pid, 56.9, -152.1);
    assert.deepEqual(at(t, pid), { lat: 56.9, lon: -152.1 });
    assert.deepEqual([...t.dirty].sort(), Object.values(lids(t)).slice(0, 2).sort());
  });

  test('a vertex on a shared edge goes into both rings', () => {
    const t = load();
    const { West, 'East (Base)': East } = lids(t);
    const edge = t.region(West).ring.indexOf(pidAt(t, -152, 57));
    const pid = t.insertVertex(West, edge, 57.5, -152);
    assert.equal(t.region(West).ring.length, 5);
    assert.equal(t.region(East).ring.length, 5);
    assert.equal(t.isShared(pid), true);
    assert.equal(t.dirty.size, 2);
    // Next to the edge's ends in both.
    for (const lid of [West, East]) {
      const ring = t.region(lid).ring;
      const i = ring.indexOf(pid);
      const neighbours = [ring[(i + ring.length - 1) % ring.length], ring[(i + 1) % ring.length]].sort();
      assert.deepEqual(neighbours, [pidAt(t, -152, 57), pidAt(t, -152, 58)].sort());
    }
  });

  test('a vertex on an outer edge goes into its region only', () => {
    const t = load();
    const { West } = lids(t);
    // The west edge: from (-153, 58) back to (-153, 57).
    const pid = t.insertVertex(West, t.region(West).ring.indexOf(pidAt(t, -153, 58)), 57.5, -153);
    assert.equal(t.isShared(pid), false);
    assert.deepEqual([...t.dirty], [West]);
  });

  test('deleteVertex keeps three, and shares out the rest', () => {
    const t = load();
    const { West, 'East (Base)': East } = lids(t);
    const shared = pidAt(t, -152, 57);
    assert.equal(t.deleteVertex(West, shared), null);
    assert.equal(t.region(West).ring.length, 3);
    assert.equal(t.isShared(shared), false, 'East still has it');
    assert.ok(t.points.has(shared));
    assert.equal(t.deleteVertex(West, t.region(West).ring[0]), editor.REGION_MIN_VERTICES);
    assert.equal(t.region(West).ring.length, 3);
    assert.deepEqual([...t.dirty], [West]);
    assert.equal(t.deleteVertex(East, shared), null);
    assert.equal(t.points.has(shared), false, 'no region has it');
  });

  test('deleteVertex refuses a vertex the region hasn’t', () => {
    const t = load();
    const { West } = lids(t);
    const ring = [...t.region(West).ring];
    assert.throws(() => t.deleteVertex(West, pidAt(t, -151, 57)), /isn’t in region/);
    assert.deepEqual(t.region(West).ring, ring);
    assert.equal(t.dirty.size, 0);
  });

  test('deleteVertexEverywhere says how many regions kept it', () => {
    const t = load();
    const { West } = lids(t);
    t.deleteVertex(West, pidAt(t, -153, 57));
    assert.equal(t.deleteVertexEverywhere(pidAt(t, -152, 57)), 'Still in 1 region, which has only 3 corners.');
    assert.equal(t.region(lids(t)['East (Base)']).ring.length, 3);
    const two = new RegionTopology([feature(1, 'A', box(0, 0, 1, 1).slice(0, 3).concat([[0, 0]])), feature(2, 'B', [[0, 0], [1, 0], [0, -1], [0, 0]])]);
    assert.equal(two.deleteVertexEverywhere(pidAt(two, 0, 0)), 'Still in 2 regions, which have only 3 corners.');
    const fresh = load();
    const top = pidAt(fresh, -152, 58);
    assert.equal(fresh.deleteVertexEverywhere(top), null, 'from both');
    assert.equal(fresh.points.has(top), false);
  });

  test('mergeInto joins a vertex into another, but not where a ring would drop below three', () => {
    const t = new RegionTopology([feature(1, 'A', box(0, 0, 1, 1)), feature(2, 'B', box(2, 0, 3, 1))]);
    const { B } = lids(t);
    const from = pidAt(t, 2, 0), to = pidAt(t, 1, 0);
    assert.equal(t.mergeInto(from, to), null);
    assert.equal(t.points.has(from), false);
    assert.ok(t.region(B).ring.includes(to));
    assert.equal(t.isShared(to), true);
    assert.deepEqual([...t.dirty], [B]);
    // A neighbour onto a triangle's: the triangle keeps it.
    const tri = new RegionTopology([feature(1, 'T', [[0, 0], [1, 0], [0, 1], [0, 0]])]);
    const a = pidAt(tri, 0, 0), b = pidAt(tri, 1, 0);
    assert.equal(tri.mergeInto(a, b), 'Not joined in 1 region, which would have fewer than 3 corners.');
    assert.equal(tri.region(lids(tri).T).ring.length, 3);
    assert.ok(tri.points.has(a), 'still in its ring');
    assert.equal(tri.dirty.size, 0);
    // A neighbour in a square: it drops out.
    const sq = new RegionTopology([feature(1, 'S', box(0, 0, 1, 1))]);
    const dropped = pidAt(sq, 0, 0);
    assert.equal(sq.mergeInto(dropped, pidAt(sq, 1, 0)), null);
    assert.equal(sq.region(lids(sq).S).ring.length, 3);
    assert.equal(sq.points.has(dropped), false);
  });

  test('rename trims, and changes only a different name', () => {
    const t = load();
    const { West } = lids(t);
    t.rename(West, ' West ');
    assert.equal(t.dirty.size, 0);
    t.rename(West, 'Western ');
    assert.equal(t.region(West).name, 'Western');
    assert.deepEqual([...t.dirty], [West]);
  });

  test('rename ignores a blank name', () => {
    const t = load();
    const { West } = lids(t);
    t.rename(West, '  ');
    assert.equal(t.region(West).name, 'West');
    assert.equal(t.dirty.size, 0);
    assert.equal(t.saveProblem(), null);
  });
});

describe('drawing', () => {
  test('a drawn ring becomes an unnamed region, joined to the corners it reused', () => {
    const t = load();
    const shared = pidAt(t, -151, 58);
    const draft = [shared, t.addPoint(59, -151), t.addPoint(59, -150)];
    const lid = t.addRegion(draft);
    assert.deepEqual(plain(t.region(lid)), { lid, dbId: null, name: '', ring: draft });
    assert.equal(t.isShared(shared), true);
    assert.equal(t.isShared(draft[1]), false);
    assert.ok(t.dirty.has(lid));
    assert.equal(t.saveProblem(), 'Name the new region before saving.');
    t.addRegion([t.addPoint(61, -151), t.addPoint(61, -150), t.addPoint(62, -150)]);
    assert.equal(t.saveProblem(), 'Name the 2 new regions before saving.');
    t.rename(lid, 'North');
    assert.equal(t.saveProblem(), 'Name the new region before saving.');
  });

  test('discardDraft drops only the drawing’s new vertices', () => {
    const t = load();
    const kept = pidAt(t, -151, 58);
    const fresh = t.addPoint(59, -151);
    t.discardDraft([kept, fresh]);
    assert.ok(t.points.has(kept));
    assert.equal(t.points.has(fresh), false);
  });

  test('removeRegion keeps the vertices others have', () => {
    const t = load();
    const { West, 'East (Base)': East } = lids(t);
    t.rename(West, 'W');
    t.removeRegion(West);
    assert.equal(t.region(West), undefined);
    assert.equal(t.points.size, 4);
    assert.equal(t.dirty.size, 0);
    assert.equal(t.hasShared(East), false);
  });
});

describe('saving', () => {
  test('creates the new, updates the changed, and each is saved once its write is', async () => {
    const t = load();
    t.moveVertex(pidAt(t, -153, 57), 56.5, -153);
    const lid = t.addRegion([t.addPoint(60, 0), t.addPoint(60, 1), t.addPoint(61, 0)]);
    t.rename(lid, 'North');
    const created = [], updated = [];
    await t.save({
      create: async (body) => { created.push(body.name); return { id: 9 }; },
      update: async (id, body) => { updated.push([id, body.name, body.geojson.coordinates[0][0]]); },
    });
    assert.deepEqual(created, ['North']);
    assert.deepEqual(updated, [[1, 'West', [-153, 56.5]]]);
    assert.equal(t.region(lid).dbId, 9);
    assert.equal(t.dirty.size, 0);
  });

  test('a failed write throws once the others are done, and only it stays changed', async () => {
    const t = load();
    const { West, 'East (Base)': East } = lids(t);
    t.rename(West, 'W');
    t.rename(East, 'E (Base)');
    const refused = new Error('refused');
    await assert.rejects(t.save({
      create: async () => ({ id: 0 }),
      update: async (id) => { if (id === 2) throw refused; },
    }), refused);
    assert.deepEqual([...t.dirty], [East]);
  });

  test('a save while one is out is that one: a new region is created once', async () => {
    const t = load();
    const lid = t.addRegion([t.addPoint(60, 0), t.addPoint(60, 1), t.addPoint(61, 0)]);
    t.rename(lid, 'North');
    let creates = 0;
    let finish;
    const writes = {
      create: () => { creates++; return new Promise((resolve) => { finish = () => resolve({ id: 9 }); }); },
      update: async () => {},
    };
    const first = t.save(writes);
    const second = t.save(writes);
    assert.equal(second, first);
    assert.throws(() => t.removeRegion(lid), /A save is out/);
    finish();
    await first;
    assert.equal(creates, 1);
    assert.equal(t.region(lid).dbId, 9);
    assert.equal(t.dirty.size, 0);
  });

  test('a region changed while its write is out is written again', async () => {
    const t = load();
    const { West } = lids(t);
    t.rename(West, 'W');
    let finish;
    const saving = t.save({
      create: async () => ({ id: 0 }),
      update: () => new Promise((resolve) => { finish = resolve; }),
    });
    t.moveVertex(pidAt(t, -153, 58), 58.5, -153);
    await Promise.resolve();
    const bodies = [];
    const first = finish;
    finish = null;
    first();
    // The second round's write.
    while (!finish) await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(t.save({}), saving, 'still the one save');
    finish();
    await saving;
    assert.equal(t.dirty.size, 0);
    assert.ok(t.polygon(West).coordinates[0].some(([lon, lat]) => lon === -153 && lat === 58.5));
  });
});

test('the list’s wording', () => {
  const t = load();
  const [west, east, islands] = t.regions;
  assert.equal(editor.regionDetail(west), '4 corners');
  assert.equal(editor.regionDetail(east), 'Home base · 4 corners');
  assert.equal(editor.regionDetail(islands), 'MultiPolygon');
  assert.equal(editor.regionsCount(1), '1 region');
  assert.equal(editor.regionsCount(3), '3 regions');
  assert.equal(editor.regionDeleteQuestion(west), 'Delete “West”?');
  assert.equal(editor.regionDeleteQuestion({ name: '' }), 'Delete this new region?');
});

test('the page’s RegionTopology is core’s', () => {
  const engine = loadEngine();
  const t = new engine.RegionTopology([feature(1, 'West', WEST)]);
  assert.equal(t.points.size, 4);
  assert.equal(engine.regionDeleteQuestion(t.regions[0]), 'Delete “West”?');
});
