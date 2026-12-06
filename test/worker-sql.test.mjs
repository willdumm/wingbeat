// The Worker's SQL, through its real routes: the bulk flight-corrections upsert, the
// duty-day statement, the edit_history triggers (migration 0002), the
// incremental corrections sync (ENTRIES_SINCE_SQL) and the edit conflict check
// (base_history_id), plus route validation around them, and GET /api/flights/complete's
// ground trail, the response shapes of the flights, duty, bootstrap, trackers, aircraft and
// pilots reads, the writes exactly as the web sends them (through @wingbeat/core's client,
// which checks their responses too), the request validation (the core request schemas),
// and the app routes' responses against every compat snapshot (core's api/compat/<level>.ts).
// test/worker.mjs runs src/index.ts in Miniflare on a fresh D1 database with every
// migration applied (Miniflare's SQLite may differ slightly from production D1's).
//
// One Worker and database serve the whole file, so each test uses its own flights (fresh
// start times from next()) and dates, and reads only the history written since its mark().

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as z from 'zod/mini';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startWorker, splitSql } from './worker.mjs';
import { importCore } from './core.mjs';

/** A file in the repo, by its path from the root. */
const repoFile = (rel) => readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', rel), 'utf8');

let w;
before(async () => {
  w = await startWorker();
  await w.db.batch([
    w.db.prepare("INSERT INTO aircraft (tail_number) VALUES ('N1'), ('N2')"),
    w.db.prepare("INSERT INTO pilots (id, name) VALUES (1, 'Pat'), (2, 'Quinn')"),
    w.db.prepare(`INSERT INTO trackers (id, name, type, source_url) VALUES
      (1, 'One', 'spot', 'https://example.com/1'), (2, 'Two', 'spot', 'https://example.com/2')`),
  ]);
});
after(() => w?.dispose());

let clock = 1_780_000_000;
/** A start time no other test uses. */
const next = () => (clock += 100_000);

/** Inserts a tracker's flight; returns its id. */
async function trackerFlight(start, end = start + 3600, { tracker = 1, pilot = 1, tail = 'N1' } = {}) {
  const r = await w.run('INSERT INTO flights (tracker_id, start_time, end_time, pilot_id, aircraft_tail) VALUES (?, ?, ?, ?, ?) RETURNING id',
    tracker, start, end, pilot, tail);
  return r.results[0].id;
}

/** The newest edit_history id. */
const mark = async () => (await w.first('SELECT COALESCE(MAX(id), 0) AS id FROM edit_history')).id;

/** edit_history rows after the mark, oldest first, with before/after parsed. */
async function historySince(m) {
  const rows = await w.all('SELECT * FROM edit_history WHERE id > ? ORDER BY id', m);
  return rows.map(r => ({ ...r, before: r.before && JSON.parse(r.before), after: r.after && JSON.parse(r.after) }));
}

const correction = (tracker, fst) =>
  w.first('SELECT * FROM flight_corrections WHERE tracker_id = ? AND flight_start_time = ?', tracker, fst);
const dutyDay = (pilot, date) => w.first('SELECT * FROM duty_days WHERE pilot_id = ? AND date = ?', pilot, date);

const bulk = (flights, set) => w.request('POST', '/api/flight-corrections/bulk', { flights, set });
const ref = (fst, tracker = 1) => ({ tracker_id: tracker, flight_start_time: fst });

/** A response body matches its core schema. */
function assertShape(schema, body) {
  const r = z.safeParse(schema, body);
  assert.ok(r.success, JSON.stringify(r.error?.issues));
}

describe('POST /api/flight-corrections/bulk', () => {
  test('Part 91 inserts rows for flights without one, attributed to the signed-in user', async () => {
    const a = next(), b = next();
    const m = await mark();
    const r = await bulk([ref(a), ref(b)], { part91: true });
    assert.equal(r.status, 200);
    for (const fst of [a, b]) {
      const row = await correction(1, fst);
      assert.equal(row.part91, 1);
      assert.equal(row.excluded, 0);
      assert.equal(row.unpaid, 0);
    }
    const h = await historySince(m);
    assert.deepEqual(h.map(x => [x.action, x.entity_key, x.user_id, x.user_name]),
      [['insert', `1/${a}`, 1, 'Ada Admin'], ['insert', `1/${b}`, 1, 'Ada Admin']]);
    // recordedBatch clears the actor in the same batch.
    assert.equal((await w.all('SELECT * FROM edit_actor')).length, 0);
  });

  test('keeps the other corrections, and Part 135 clears unpaid (tracked and manual)', async () => {
    const a = next();
    await w.run("INSERT INTO flight_corrections (tracker_id, flight_start_time, remark, part91, unpaid) VALUES (1, ?, 'Training', 1, 1)", a);
    const manual = await w.request('POST', '/api/flight-corrections',
      { pilot_id: 1, start_time: next(), end_time: clock + 3600, part91: true, unpaid: true, remark: 'Ferry' });
    assert.equal(manual.status, 200);
    const id = manual.body.entry.id;

    assert.equal((await bulk([ref(a), { entry_id: id }], { part91: false })).status, 200);
    const row = await correction(1, a);
    assert.deepEqual([row.part91, row.unpaid, row.remark], [0, 0, 'Training']);
    const m2 = await w.first('SELECT * FROM flight_corrections WHERE id = ?', id);
    assert.deepEqual([m2.part91, m2.unpaid, m2.remark, m2.pilot_id], [0, 0, 'Ferry', 1]);
  });

  test('removing keeps Part 91 and unpaid', async () => {
    const a = next();
    await w.run('INSERT INTO flight_corrections (tracker_id, flight_start_time, part91, unpaid) VALUES (1, ?, 1, 1)', a);
    await bulk([ref(a)], { excluded: true });
    const row = await correction(1, a);
    assert.deepEqual([row.part91, row.unpaid, row.excluded], [1, 1, 1]);
  });

  test('restore and Part 135 insert no rows for flights without corrections', async () => {
    const a = next(), b = next();
    const m = await mark();
    assert.equal((await bulk([ref(a), ref(b)], { excluded: false })).status, 200);
    assert.equal((await bulk([ref(a), ref(b)], { part91: false })).status, 200);
    assert.equal(await correction(1, a), null);
    assert.equal(await correction(1, b), null);
    assert.deepEqual(await historySince(m), []);
  });

  test('a row left empty is deleted, recorded as an update and a delete', async () => {
    const a = next();
    await bulk([ref(a)], { excluded: true });
    const m = await mark();
    await bulk([ref(a)], { excluded: false });
    assert.equal(await correction(1, a), null);
    assert.deepEqual((await historySince(m)).map(x => [x.action, x.entity_key]), [['update', `1/${a}`], ['delete', `1/${a}`]]);
  });

  test("the cleanup only touches the request's own tracked flights", async () => {
    // An empty row elsewhere (written outside the routes, say): not this request's to delete.
    const other = next(), a = next(), b = next();
    await w.run('INSERT INTO flight_corrections (tracker_id, flight_start_time) VALUES (2, ?)', other);
    await bulk([ref(a)], { excluded: true });
    await bulk([ref(b, 2)], { part91: true });
    const m = await mark();
    await bulk([ref(a), ref(b, 2)], { excluded: false });
    assert.equal(await correction(1, a), null);
    assert.notEqual(await correction(2, b), null);
    assert.notEqual(await correction(2, other), null, 'the unrelated empty row is kept');
    assert.ok((await historySince(m)).every(x => x.entity_key !== `2/${other}`));
  });

  test('setting what a flight already has records nothing', async () => {
    const a = next();
    await bulk([ref(a)], { part91: true });
    await w.run('UPDATE flight_corrections SET updated_at = 0 WHERE tracker_id = 1 AND flight_start_time = ?', a);
    const m = await mark();
    await bulk([ref(a)], { part91: true });
    assert.ok((await correction(1, a)).updated_at > 0, 'the row was written');
    assert.deepEqual(await historySince(m), []);
  });

  test('refuses an unknown tracker, a bad ref and a viewer', async () => {
    assert.equal((await bulk([ref(next(), 99)], { part91: true })).status, 400);
    assert.equal((await bulk([{ tracker_id: 1 }], { part91: true })).status, 400);
    assert.equal((await bulk([ref(next())], {})).status, 400);
    const r = await w.request('POST', '/api/flight-corrections/bulk', { flights: [ref(next())], set: { part91: true } }, { as: 'viewer' });
    assert.equal(r.status, 403);
  });
});

describe('PUT /api/duty-days/:pilot', () => {
  const put = (body, pilot = 1) => w.request('PUT', '/api/duty-days/' + pilot, body);

  test('rest_designated_at is set when rest is marked, kept on later edits, cleared when unmarked', async () => {
    const date = '2026-01-05';
    assert.equal((await put({ dates: [date], rest: true })).status, 200);
    const first = await dutyDay(1, date);
    assert.equal(first.rest, 1);
    assert.ok(first.rest_designated_at > 1_700_000_000, 'set to now');

    // An older designation survives an edit that keeps rest (the note, here).
    await w.run('UPDATE duty_days SET rest_designated_at = 1000 WHERE pilot_id = 1 AND date = ?', date);
    await put({ dates: [date], rest: true, note: 'Weathered in' });
    const kept = await dutyDay(1, date);
    assert.deepEqual([kept.rest, kept.rest_designated_at, kept.note], [1, 1000, 'Weathered in']);

    await put({ dates: [date], rest: false, note: 'Weathered in' });
    const unmarked = await dutyDay(1, date);
    assert.deepEqual([unmarked.rest, unmarked.rest_designated_at], [0, null]);
  });

  test('duty times replace rest, and a range writes every date', async () => {
    const dates = ['2026-01-10', '2026-01-11', '2026-01-12'];
    await put({ dates, rest: true });
    await put({ dates, duty_start: '07:00', duty_end: '01:30' });
    for (const date of dates) {
      const d = await dutyDay(1, date);
      assert.deepEqual([d.duty_start, d.duty_end, d.rest, d.rest_designated_at], ['07:00', '01:30', 0, null]);
    }
  });

  test('a note-only day is stored with null times; a day with nothing is deleted', async () => {
    const date = '2026-01-20';
    await put({ dates: [date], duty_start: '08:00', duty_end: '17:00' });
    await put({ dates: [date], note: '  Sim checkride  ' });
    const d = await dutyDay(1, date);
    assert.deepEqual([d.duty_start, d.duty_end, d.rest, d.rest_designated_at, d.note], [null, null, 0, null, 'Sim checkride']);

    const m = await mark();
    await put({ dates: [date, '2026-01-21'], note: '' });
    assert.equal(await dutyDay(1, date), null);
    assert.deepEqual((await historySince(m)).map(x => [x.entity, x.action, x.entity_key]), [['duty_days', 'delete', `1/${date}`]]);
  });

  test('refuses equal duty start and end', async () => {
    const r = await put({ dates: ['2026-01-25'], duty_start: '08:00', duty_end: '08:00' });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /differ/);
    assert.equal(await dutyDay(1, '2026-01-25'), null);
  });
});

describe('edit_history triggers (migration 0002)', () => {
  test('flight_corrections: insert, update and delete, with the row before and after', async () => {
    const a = next();
    const m = await mark();
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: a, remark: 'Check' });
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: a, remark: 'Checkride' });
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: a });
    const h = await historySince(m);
    assert.deepEqual(h.map(x => [x.entity, x.entity_key, x.action, x.user_name]), [
      ['flight_corrections', `1/${a}`, 'insert', 'Ada Admin'],
      ['flight_corrections', `1/${a}`, 'update', 'Ada Admin'],
      ['flight_corrections', `1/${a}`, 'delete', 'Ada Admin'],
    ]);
    assert.equal(h[0].before, null);
    assert.equal(h[0].after.remark, 'Check');
    assert.equal('updated_at' in h[0].after, false);
    assert.deepEqual([h[1].before.remark, h[1].after.remark], ['Check', 'Checkride']);
    assert.equal(h[2].before.remark, 'Checkride');
    assert.equal(h[2].after, null);
  });

  test("a manual flight's key is manual/<id>", async () => {
    const m = await mark();
    const r = await w.request('POST', '/api/flight-corrections', { pilot_id: 2, start_time: next(), end_time: clock + 600 });
    const id = r.body.entry.id;
    assert.equal((await w.request('DELETE', '/api/flight-corrections/' + id)).status, 200);
    assert.deepEqual((await historySince(m)).map(x => [x.entity_key, x.action]), [[`manual/${id}`, 'insert'], [`manual/${id}`, 'delete']]);
  });

  test('duty_days: insert, update and delete', async () => {
    const date = '2026-02-01';
    const m = await mark();
    await w.request('PUT', '/api/duty-days/2', { dates: [date], duty_start: '06:00', duty_end: '14:00' });
    await w.request('PUT', '/api/duty-days/2', { dates: [date], duty_start: '06:00', duty_end: '15:00' });
    await w.request('POST', '/api/duty-days/2/clear', { dates: [date] });
    const h = await historySince(m);
    assert.deepEqual(h.map(x => [x.entity, x.entity_key, x.action, x.user_id]),
      [['duty_days', `2/${date}`, 'insert', 1], ['duty_days', `2/${date}`, 'update', 1], ['duty_days', `2/${date}`, 'delete', 1]]);
    assert.deepEqual([h[1].before.duty_end, h[1].after.duty_end], ['14:00', '15:00']);
  });

  test('an update that changes nothing, or only updated_at, is not recorded', async () => {
    const a = next(), date = '2026-02-05';
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: a, remark: 'Same' });
    await w.request('PUT', '/api/duty-days/1', { dates: [date], rest: true });
    const m = await mark();
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: a, remark: 'Same' });
    await w.run('UPDATE flight_corrections SET updated_at = updated_at + 5 WHERE tracker_id = 1 AND flight_start_time = ?', a);
    await w.request('PUT', '/api/duty-days/1', { dates: [date], rest: true });
    assert.deepEqual(await historySince(m), []);
  });

  test('a write outside the routes is recorded with no user', async () => {
    const a = next();
    const m = await mark();
    await w.run("INSERT INTO flight_corrections (tracker_id, flight_start_time, remark) VALUES (2, ?, 'Script')", a);
    const [h] = await historySince(m);
    assert.deepEqual([h.entity_key, h.action, h.user_id, h.user_name], [`2/${a}`, 'insert', null, null]);
  });

  test('edit_history is append-only', async () => {
    await w.run("INSERT INTO flight_corrections (tracker_id, flight_start_time, remark) VALUES (2, ?, 'x')", next());
    await assert.rejects(w.run("UPDATE edit_history SET user_name = 'Mallory'"), /append-only/);
    await assert.rejects(w.run('DELETE FROM edit_history'), /append-only/);
  });

  test('a failed write records nothing (the batch is one transaction)', async () => {
    const m = await mark();
    // The CHECK on unpaid fails the upsert after edit_actor was set.
    await assert.rejects(w.db.batch([
      w.db.prepare("INSERT INTO edit_actor (id, user_id, user_name) VALUES (1, 1, 'Ada Admin')"),
      w.db.prepare('INSERT INTO flight_corrections (tracker_id, flight_start_time) VALUES (1, ?)').bind(next()),
      w.db.prepare('INSERT INTO flight_corrections (tracker_id, flight_start_time, unpaid) VALUES (1, ?, 1)').bind(next()),
      w.db.prepare('DELETE FROM edit_actor'),
    ]));
    assert.deepEqual(await historySince(m), []);
    assert.equal((await w.all('SELECT * FROM edit_actor')).length, 0);
  });
});

describe('flights_assignment_history_au (migration 0002)', () => {
  test("a tracked flight's reassignment is recorded under <tracker_id>/<start_time>", async () => {
    const s = next();
    const id = await trackerFlight(s);
    const m = await mark();
    const r = await w.request('PUT', '/api/flights/assignment', { flight_ids: [id], pilot_id: 2, aircraft_tail: 'N2' });
    assert.equal(r.status, 200);
    const h = await historySince(m);
    assert.equal(h.length, 1);
    assert.deepEqual([h[0].entity, h[0].entity_key, h[0].action, h[0].user_name], ['flight_assignment', `1/${s}`, 'update', 'Ada Admin']);
    assert.deepEqual(h[0].before, { pilot_id: 1, aircraft_tail: 'N1' });
    assert.deepEqual(h[0].after, { pilot_id: 2, aircraft_tail: 'N2' });
  });

  test('a partial assignment leaves the other field alone; an explicit null clears', async () => {
    const id = await trackerFlight(next());
    const row = () => w.first('SELECT pilot_id, aircraft_tail FROM flights WHERE id = ?', id);
    const put = async (body) => assert.equal((await w.request('PUT', '/api/flights/assignment', { flight_ids: [id], ...body })).status, 200);
    await put({ pilot_id: 2 });
    assert.deepEqual(await row(), { pilot_id: 2, aircraft_tail: 'N1' });
    await put({ aircraft_tail: 'N2' });
    assert.deepEqual(await row(), { pilot_id: 2, aircraft_tail: 'N2' });
    await put({ pilot_id: null });
    assert.deepEqual(await row(), { pilot_id: null, aircraft_tail: 'N2' });
    await put({ aircraft_tail: null });
    assert.deepEqual(await row(), { pilot_id: null, aircraft_tail: null });
  });

  test('assigning what a flight already has, or changing other columns, records nothing', async () => {
    const id = await trackerFlight(next());
    const m = await mark();
    await w.request('PUT', '/api/flights/assignment', { flight_ids: [id], pilot_id: 1 });
    await w.run("UPDATE flights SET origin_label = 'PANC', modified_at = 5 WHERE id = ?", id);
    assert.deepEqual(await historySince(m), []);
  });
});

describe('GET /api/flight-corrections?since=', () => {
  const since = (n) => w.request('GET', '/api/flight-corrections?since=' + n);
  const byKey = (entries) => Object.fromEntries(entries.map(e => [e.tracker_id == null ? 'manual/' + e.id : e.tracker_id + '/' + e.flight_start_time, e]));

  test('returns each key changed after the cursor once: rows for live keys, deleted keys for gone ones', async () => {
    const kept = next(), gone = next(), reinserted = next();
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: gone, remark: 'Old' });
    await w.request('POST', '/api/flight-corrections', { tracker_id: 2, flight_start_time: reinserted, remark: 'First' });
    const firstId = (await correction(2, reinserted)).id;
    const doomed = (await w.request('POST', '/api/flight-corrections', { pilot_id: 1, start_time: next(), end_time: clock + 60 })).body.entry.id;

    const cursor = await mark();
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: kept, remark: 'A' });
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: kept, remark: 'B' });
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: gone });   // deletes it
    await w.request('POST', '/api/flight-corrections', { tracker_id: 2, flight_start_time: reinserted });
    await w.request('POST', '/api/flight-corrections', { tracker_id: 2, flight_start_time: reinserted, remark: 'Second' });
    const manual = (await w.request('POST', '/api/flight-corrections', { pilot_id: 2, start_time: next(), end_time: clock + 60 })).body.entry.id;
    await w.request('DELETE', '/api/flight-corrections/' + doomed);
    // Other entities' history doesn't show up here.
    await w.request('PUT', '/api/duty-days/1', { dates: ['2026-03-01'], rest: true });

    const r = await since(cursor);
    assert.equal(r.status, 200);
    assert.equal(r.body.full, undefined);
    const entries = byKey(r.body.entries);
    assert.deepEqual(Object.keys(entries).sort(), [`1/${kept}`, `2/${reinserted}`, `manual/${manual}`].sort());
    assert.equal(r.body.entries.length, 3, 'each key once');
    assert.equal(entries[`1/${kept}`].remark, 'B');
    assert.equal(entries[`2/${reinserted}`].remark, 'Second');
    assert.notEqual(entries[`2/${reinserted}`].id, firstId, 'the re-inserted row, under its new id');
    assert.equal('key' in entries[`1/${kept}`], false);
    assert.deepEqual([...r.body.deleted].sort(), [`1/${gone}`, `manual/${doomed}`].sort());
    // The cursor is the newest id of any entity (the duty day's here), so it doubles as the
    // flight form's base_history_id.
    const newest = await mark();
    assert.equal(r.body.last_history_id, newest);

    // Caught up: nothing.
    const again = await since(newest);
    assert.deepEqual([again.body.entries.length, again.body.deleted.length, again.body.last_history_id], [0, 0, newest]);
  });

  test('without a cursor, or with one past the newest id, returns every row and full', async () => {
    const all = await w.all('SELECT id FROM flight_corrections ORDER BY id');
    for (const n of [0, 10_000_000]) {
      const r = await since(n);
      assert.equal(r.body.full, true);
      assert.deepEqual(r.body.entries.map(e => e.id), all.map(e => e.id));
      assert.deepEqual(r.body.deleted, []);
    }
  });
});

describe('POST /api/flight-corrections validation', () => {
  const post = (body) => w.request('POST', '/api/flight-corrections', body);

  test("refuses a corrected departure after the tracker's arrival, allows one equal to it", async () => {
    const s = next();
    await trackerFlight(s, s + 3600);
    const late = await post({ tracker_id: 1, flight_start_time: s, start_time: s + 3660 });
    assert.equal(late.status, 400);
    assert.match(late.body.error, /arrival would be before the departure/);
    const equal = await post({ tracker_id: 1, flight_start_time: s, start_time: s + 3600 });
    assert.equal(equal.status, 200);
    assert.equal(equal.body.entry.start_time, s + 3600);
  });

  test('refuses a corrected arrival before the tracked departure', async () => {
    const s = next();
    await trackerFlight(s, s + 3600);
    const r = await post({ tracker_id: 1, flight_start_time: s, end_time: s - 60 });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /arrival would be before the departure/);
  });

  test('equal departure and arrival: allowed for a tracked flight, refused for a manual one', async () => {
    const s = next();
    await trackerFlight(s);
    assert.equal((await post({ tracker_id: 1, flight_start_time: s, start_time: s + 60, end_time: s + 60 })).status, 200);
    const manual = await post({ pilot_id: 1, start_time: s, end_time: s });
    assert.equal(manual.status, 400);
    assert.match(manual.body.error, /end_time must be after start_time/);
  });

  test('assign goes to the flight at (tracker_id, flight_start_time) only', async () => {
    const s = next(), other = next();
    const target = await trackerFlight(s, s + 3600, { tracker: 1 });
    const sameStartOtherTracker = await trackerFlight(s, s + 3600, { tracker: 2 });
    const otherFlight = await trackerFlight(other, other + 3600, { tracker: 1 });
    const m = await mark();
    const r = await post({ tracker_id: 1, flight_start_time: s, remark: 'Swap', assign: { pilot_id: 2 } });
    assert.equal(r.status, 200);
    const pilots = await w.all('SELECT id, pilot_id, aircraft_tail FROM flights WHERE id IN (?, ?, ?) ORDER BY id', target, sameStartOtherTracker, otherFlight);
    assert.deepEqual(pilots.map(f => [f.id, f.pilot_id, f.aircraft_tail]),
      [[target, 2, 'N1'], [sameStartOtherTracker, 1, 'N1'], [otherFlight, 1, 'N1']]);
    // The correction and the assignment in one write, both attributed.
    assert.deepEqual((await historySince(m)).map(x => [x.entity, x.entity_key, x.user_name]),
      [['flight_corrections', `1/${s}`, 'Ada Admin'], ['flight_assignment', `1/${s}`, 'Ada Admin']]);
  });

  test('an assign with no correction leaves no row; an assign with no flight is refused', async () => {
    const s = next();
    const id = await trackerFlight(s);
    const r = await post({ tracker_id: 1, flight_start_time: s, assign: { aircraft_tail: 'N2' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.entry, null);
    assert.equal(await correction(1, s), null);
    assert.equal((await w.first('SELECT aircraft_tail FROM flights WHERE id = ?', id)).aircraft_tail, 'N2');

    const missing = await post({ tracker_id: 1, flight_start_time: next(), remark: 'x', assign: { pilot_id: 2 } });
    assert.equal(missing.status, 400);
    assert.match(missing.body.error, /no flight starting at flight_start_time/);
  });
});

describe('edit conflicts (base_history_id)', () => {
  const post = (body) => w.request('POST', '/api/flight-corrections', body);
  const putDays = (body, pilot = 1) => w.request('PUT', '/api/duty-days/' + pilot, body);
  /** Writes fn()'s statements as another admin would (edit_actor set, as recordedBatch does). */
  async function asOther(fn) {
    await w.db.batch([
      w.db.prepare("INSERT OR REPLACE INTO edit_actor (id, user_id, user_name) VALUES (1, 3, 'Bea Other')"),
      ...fn(),
      w.db.prepare('DELETE FROM edit_actor'),
    ]);
  }

  test('a tracked flight: refused after a change to its corrections or its assignment, with who and when', async () => {
    const s = next();
    const id = await trackerFlight(s);
    const base = await mark();
    const save = { tracker_id: 1, flight_start_time: s, remark: 'Mine', base_history_id: base };

    await asOther(() => [w.db.prepare("INSERT INTO flight_corrections (tracker_id, flight_start_time, remark) VALUES (1, ?, 'Theirs')").bind(s)]);
    const r = await post(save);
    assert.equal(r.status, 409);
    assert.equal(r.body.conflict.user_name, 'Bea Other');
    assert.ok(r.body.conflict.at > 1_700_000_000);
    assert.equal(r.body.conflict.id, await mark());
    assert.match(r.body.error, /Changed by Bea Other/);
    assert.equal((await correction(1, s)).remark, 'Theirs', 'nothing written');
    assert.equal((await w.first('SELECT COUNT(*) AS n FROM edit_actor')).n, 0);

    // From the new base it goes through.
    assert.equal((await post({ ...save, base_history_id: await mark() })).status, 200);
    assert.equal((await correction(1, s)).remark, 'Mine');

    // An aircraft/pilot change (PUT /api/flights/assignment) counts too.
    const base2 = await mark();
    assert.equal((await w.request('PUT', '/api/flights/assignment', { flight_ids: [id], pilot_id: 2 })).status, 200);
    const r2 = await post({ ...save, remark: 'Again', base_history_id: base2 });
    assert.equal(r2.status, 409);
    assert.equal(r2.body.conflict.user_name, 'Ada Admin');
    assert.equal((await correction(1, s)).remark, 'Mine');
  });

  test("other records' changes, and a save without base_history_id, aren't conflicts", async () => {
    const s = next(), other = next();
    await trackerFlight(s);
    const base = await mark();
    await post({ tracker_id: 1, flight_start_time: other, remark: 'Elsewhere' });
    await putDays({ dates: ['2026-04-01'], rest: true });
    assert.equal((await post({ tracker_id: 1, flight_start_time: s, remark: 'A', base_history_id: base })).status, 200);
    // Stale, but unchecked: the API stays as it was for callers that don't send one.
    assert.equal((await post({ tracker_id: 1, flight_start_time: s, remark: 'B' })).status, 200);
    assert.equal((await correction(1, s)).remark, 'B');
  });

  test('a manual flight: PUT and DELETE are checked against its row', async () => {
    const created = (await post({ pilot_id: 1, start_time: next(), end_time: clock + 600 })).body.entry;
    const base = await mark();
    const body = { pilot_id: 1, start_time: created.start_time, end_time: created.end_time, remark: 'Mine', base_history_id: base };
    await asOther(() => [w.db.prepare("UPDATE flight_corrections SET remark = 'Theirs' WHERE id = ?").bind(created.id)]);
    const r = await w.request('PUT', '/api/flight-corrections/' + created.id, body);
    assert.equal(r.status, 409);
    assert.equal(r.body.conflict.user_name, 'Bea Other');
    const del = await w.request('DELETE', `/api/flight-corrections/${created.id}?base_history_id=${base}`);
    assert.equal(del.status, 409);
    assert.ok(await w.first('SELECT 1 FROM flight_corrections WHERE id = ?', created.id), 'not deleted');
    assert.equal((await w.request('DELETE', `/api/flight-corrections/${created.id}?base_history_id=${await mark()}`)).status, 200);
  });

  test('a Through range: a change to any of its days is a conflict, for a save and a clear', async () => {
    const dates = ['2026-05-01', '2026-05-02', '2026-05-03'];
    const base = await mark();
    await asOther(() => [w.db.prepare("INSERT INTO duty_days (pilot_id, date, note) VALUES (1, '2026-05-03', 'Theirs')")]);
    const r = await putDays({ dates, rest: true, base_history_id: base });
    assert.equal(r.status, 409);
    assert.equal(r.body.conflict.user_name, 'Bea Other');
    assert.equal(await dutyDay(1, '2026-05-01'), null, 'none of the days written');
    assert.equal((await w.request('POST', '/api/duty-days/1/clear', { dates, base_history_id: base })).status, 409);
    assert.equal((await dutyDay(1, '2026-05-03')).note, 'Theirs');

    // Another pilot's same date isn't this range.
    const base2 = await mark();
    await putDays({ dates: ['2026-05-02'], rest: true }, 2);
    assert.equal((await putDays({ dates, rest: true, base_history_id: base2 })).status, 200);
  });

  test("GET /api/duty-days returns the newest history id of any entity, the day form's base", async () => {
    await post({ tracker_id: 1, flight_start_time: next(), remark: 'x' });
    const r = await w.request('GET', '/api/duty-days?pilot=1');
    assert.equal(r.status, 200);
    assert.equal(r.body.last_history_id, await mark());
    assert.ok(Array.isArray(r.body.days));
  });

  test('refuses a malformed base_history_id', async () => {
    const r = await putDays({ dates: ['2026-05-10'], rest: true, base_history_id: -1 });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /base_history_id/);
    assert.equal((await w.request('DELETE', '/api/flight-corrections/1?base_history_id=abc')).status, 400);
  });
});

describe('GET /api/flights/complete ground trail', () => {
  const now = () => Math.floor(Date.now() / 1000);

  /** Seeds tracker id with a flight over [start, end] and ground points at groundTimes. */
  async function seed(id, start, end, groundTimes) {
    await w.run("INSERT INTO trackers (id, name, type, source_url) VALUES (?, 'T', 'spot', ?)",
      id, 'https://example.com/' + id);
    const fid = (await w.run('INSERT INTO flights (tracker_id, start_time, end_time, modified_at) VALUES (?, ?, ?, 1) RETURNING id',
      id, start, end)).results[0].id;
    for (const [t, v] of [[start, 50], [end, 20]]) {
      const pid = (await w.run('INSERT INTO points (garmin_time, lat, lon, velocity_kmh, tracker_id) VALUES (?, 58, -154, ?, ?) RETURNING id',
        t, v, id)).results[0].id;
      await w.run('INSERT INTO point_flights (point_id, flight_id) VALUES (?, ?)', pid, fid);
    }
    for (const t of groundTimes) {
      await w.run('INSERT INTO points (garmin_time, lat, lon, velocity_kmh, tracker_id) VALUES (?, 58.01, -154.01, 4, ?)', t, id);
    }
  }
  const complete = async (id) => (await w.request('GET', '/api/flights/complete?tracker=' + id)).body;

  test("is the points after the last flight's end, oldest first; last_point_time is the newest point", async () => {
    const t = now();
    await seed(10, t - 3 * 3600, t - 2 * 3600, [t - 4 * 3600, t - 5400, t - 600]);
    const body = await complete(10);
    assert.deepEqual(body.ground_trail.map(p => p.t), [t - 5400, t - 600]);
    assert.deepEqual(Object.keys(body.ground_trail[0]).sort(), ['c', 'e', 'lat', 'lon', 't', 'v']);
    assert.equal(body.last_point_time, t - 600);
    // The status card's other fields still come from the flight's points.
    assert.equal(body.flights[0].points.at(-1).t, t - 2 * 3600);
  });

  test('reaches back 12 hours only; last_point_time still counts older points', async () => {
    const t = now();
    await seed(11, t - 20 * 3600, t - 19 * 3600, [t - 13 * 3600]);
    let body = await complete(11);
    assert.deepEqual(body.ground_trail, []);
    assert.equal(body.last_point_time, t - 13 * 3600);
    await w.run('INSERT INTO points (garmin_time, lat, lon, velocity_kmh, tracker_id) VALUES (?, 58, -154, 3, 11)', t - 3600);
    body = await complete(11);
    assert.deepEqual(body.ground_trail.map(p => p.t), [t - 3600]);
  });

  test("starts after the newest fast point, so flights lagging the points don't make one in flight", async () => {
    const t = now();
    const point = (id, time, v) =>
      w.run('INSERT INTO points (garmin_time, lat, lon, velocity_kmh, tracker_id) VALUES (?, 58, -154, ?, ?)', time, v, id);
    // runSegmentation has deleted the in-progress flight and not yet written it again: the
    // last flight is the previous one, and the current flight's points follow it.
    await seed(14, t - 5 * 3600, t - 4 * 3600, [t - 3600]);
    for (const dt of [1800, 1680, 1560, 120]) await point(14, t - dt, 150);
    assert.deepEqual((await complete(14)).ground_trail, []);
    // A poll stored new points and hasn't segmented them yet: fast ones past the flight's end
    // are no trail; slow ones after the newest fast one (a landing) are.
    await seed(15, t - 1800, t - 600, []);
    await point(15, t - 480, 150);
    assert.deepEqual((await complete(15)).ground_trail, []);
    await point(15, t - 360, 5);
    assert.deepEqual((await complete(15)).ground_trail.map(p => p.t), [t - 360]);
  });

  test('is empty while the latest flight is in progress, and for a tracker with no flights', async () => {
    const t = now();
    await seed(12, t - 1800, t - 60, []);
    assert.deepEqual((await complete(12)).ground_trail, []);
    await w.run("INSERT INTO trackers (id, name, type, source_url) VALUES (13, 'T', 'spot', 'https://example.com/13')");
    await w.run('INSERT INTO points (garmin_time, lat, lon, velocity_kmh, tracker_id) VALUES (?, 58, -154, 3, 13)', t - 60);
    const body = await complete(13);
    assert.deepEqual(body.ground_trail, []);
    assert.equal(body.last_point_time, t - 60);
  });
});

// Each route's real response parses with its response schema in @wingbeat/core/api, so a
// handler drifting from the contract the clients parse with fails here.
describe('response shapes: the flights route group', async () => {
  const api = await importCore('api/flights');

  test('GET /api/flights/complete, with flights, with nothing new, and with no tracker', async () => {
    const t = next();
    const fid = await trackerFlight(t, t + 1800, { tracker: 2 });
    await w.run('UPDATE flights SET modified_at = ? WHERE id = ?', t, fid);
    for (const [time, v] of [[t, 60], [t + 1800, 10]]) {
      const pid = (await w.run('INSERT INTO points (garmin_time, lat, lon, velocity_kmh, tracker_id) VALUES (?, 58, -154, ?, 2) RETURNING id', time, v)).results[0].id;
      await w.run('INSERT INTO point_flights (point_id, flight_id) VALUES (?, ?)', pid, fid);
    }
    const full = (await w.request('GET', '/api/flights/complete?tracker=2')).body;
    assert.ok(full.flights.some(f => f.id === fid));
    assertShape(api.FlightsCompleteResponse, full);
    assertShape(api.FlightsCompleteResponse,
      (await w.request('GET', '/api/flights/complete?tracker=2&since=' + full.last_modified_at)).body);
    assertShape(api.FlightsCompleteResponse, (await w.request('GET', '/api/flights/complete?tracker=999')).body);
  });

  test('GET /api/flight-corrections, full and as a delta with a deleted key', async () => {
    const a = next();
    await trackerFlight(a);
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: a, remark: 'Shape' });
    await w.request('POST', '/api/flight-corrections', { pilot_id: 1, start_time: next(), end_time: clock + 600 });
    const full = (await w.request('GET', '/api/flight-corrections')).body;
    assert.equal(full.full, true);
    assert.ok(full.entries.length >= 2);
    assertShape(api.FlightCorrectionsResponse, full);
    const m = await mark();
    await w.request('POST', '/api/flight-corrections', { tracker_id: 1, flight_start_time: a });
    const delta = (await w.request('GET', '/api/flight-corrections?since=' + m)).body;
    assert.deepEqual(delta.deleted, ['1/' + a]);
    assertShape(api.FlightCorrectionsResponse, delta);
  });
});

describe('response shapes: the duty route group', async () => {
  const api = await importCore('api/duty');

  test('GET /api/duty-days, empty and with a duty day, a rest day, a note and a default duty', async () => {
    assertShape(api.DutyLogResponse, (await w.request('GET', '/api/duty-days?pilot=999')).body);
    await w.request('PUT', '/api/duty-days/2', { dates: ['2027-02-01'], duty_start: '08:00', duty_end: '17:00' });
    await w.request('PUT', '/api/duty-days/2', { dates: ['2027-02-02'], rest: true, note: 'Shape' });
    await w.request('PUT', '/api/pilots/2/default-duty', { effective_date: '2027-01-01', duty_start: '07:00', duty_end: '16:00' });
    const log = (await w.request('GET', '/api/duty-days?pilot=2')).body;
    assert.ok(log.days.length >= 2 && log.default_duties.length >= 1);
    assertShape(api.DutyLogResponse, log);
  });

  test('GET /api/duty-methods', async () => {
    await w.request('PUT', '/api/duty-methods', { effective_date: '2027-03-01', method: 'c' });
    const body = (await w.request('GET', '/api/duty-methods')).body;
    assert.ok(body.methods.some(m => m.method === 'c'));
    assertShape(api.DutyMethodsResponse, body);
    // The duty log carries the same list.
    assertShape(api.DutyLogResponse, (await w.request('GET', '/api/duty-days?pilot=1')).body);
  });
});

describe('response shapes: bootstrap, trackers, aircraft and pilots', async () => {
  const { createApiClient } = await importCore('api/client');
  const { getBootstrap, BootstrapResponse } = await importCore('api/bootstrap');
  const { getTrackers, TrackersResponse } = await importCore('api/trackers');
  const { getAircraft, AircraftResponse } = await importCore('api/aircraft');
  const { getPilots, PilotsResponse } = await importCore('api/pilots');

  before(async () => {
    await w.db.batch([
      w.db.prepare(`UPDATE aircraft SET name = 'Cub', hobbs_time = 1000.5, hobbs_recorded_at = 1780000000, tach_correction = 0.95,
        maintenance_schedule = ? WHERE tail_number = 'N2'`).bind(JSON.stringify([
        { id: 'a', name: 'Oil', schedule_type: 'hobbs', interval_hours: 50, last_done_value: 990 },
        { id: 'b', name: 'Annual', schedule_type: 'calendar', interval_months: 12, last_done_at: 1770000000 },
        { id: 'c', name: 'ELT', schedule_type: 'calendar', interval_months: 12 },
      ])),
      w.db.prepare(`INSERT INTO tile_overlays (label, url, attribution, max_zoom, default_enabled, default_enabled_by_basemap) VALUES
        ('Sectional', 'https://example.com/{z}/{x}/{y}.png', '<a href="https://example.com">FAA</a>', 12, 1, '{"osm":true}'),
        ('Plain', 'https://example.com/p/{z}/{x}/{y}.png', NULL, NULL, 0, NULL)`),
      w.db.prepare("INSERT INTO pilot_default_duty (pilot_id, effective_date, duty_start, duty_end) VALUES (1, '2026-01-01', '08:00', '17:00')"),
    ]);
  });

  test('as the admin, through the core client (strict), with a maintenance schedule, overlays and a default duty', async () => {
    const client = createApiClient({ baseUrl: 'http://localhost', fetch: () => w.adminFetch });
    const boot = await getBootstrap(client);
    assert.equal(boot.me.role, 'admin');
    assert.ok(boot.trackers.every(t => typeof t.source_url === 'string'));
    assert.equal(boot.aircraft.find(a => a.tail_number === 'N2').maintenance_schedule.length, 3);
    assert.equal(boot.overlays.length, 2);
    assert.ok(boot.pilots.find(p => p.id === 1).default_duties.length >= 1);
    // A new tenant starts with USGS Topo (migration 0010) and no vector basemap.
    assert.deepEqual(boot.basemaps.map(b => b.id), ['usgstopo']);
    assert.ok(boot.basemaps.every(b => b.url.startsWith('https://')));
    assert.deepEqual(boot.vector_basemaps, []);
    assert.deepEqual((await getTrackers(client)).trackers, boot.trackers);
    assert.deepEqual((await getAircraft(client)).aircraft, boot.aircraft);
    assert.deepEqual((await getPilots(client)).pilots, boot.pilots);
  });

  test("a tenant's old proxied Map isn't offered, until scripts/basemaps-osm-map.sql makes it the vector map", async () => {
    const script = repoFile('scripts/basemaps-osm-map.sql');
    const w2 = await startWorker();
    try {
      await w2.db.prepare("UPDATE basemaps SET sort_order = 1 WHERE key = 'usgstopo'").run();
      await w2.db.prepare(`INSERT INTO basemaps (key, label, kind, url, attribution, max_zoom, shown, sort_order)
        VALUES ('map', 'Map', 'raster', '/api/tiles/map/{z}/{x}/{y}{r}.png', '', 19, 1, 0)`).run();
      const before = (await w2.request('GET', '/api/bootstrap')).body;
      assert.deepEqual([before.basemaps.map(b => b.id), before.vector_basemaps], [['usgstopo'], []]);
      assert.equal((await w2.request('GET', '/api/tiles/map/1/0/0.png')).status, 404);
      // Twice: the same row.
      for (let i = 0; i < 2; i++) {
        await w2.db.batch(splitSql(script).map(q => w2.db.prepare(q)));
        const boot = (await w2.request('GET', '/api/bootstrap')).body;
        assertShape(BootstrapResponse, boot);
        assert.deepEqual(boot.vector_basemaps.map(b => [b.id, b.order, b.maxZoom]), [['map', 0, 14]]);
        assert.deepEqual(boot.basemaps.map(b => b.id), ['usgstopo']);
      }
    } finally {
      await w2.dispose();
    }
  });

  test('as a viewer: trackers without their feed URL', async () => {
    const boot = (await w.request('GET', '/api/bootstrap', undefined, { as: 'viewer' })).body;
    assert.equal(boot.me.role, 'viewer');
    assert.ok(boot.trackers.length && boot.trackers.every(t => !('source_url' in t)));
    assertShape(BootstrapResponse, boot);
    assertShape(TrackersResponse, (await w.request('GET', '/api/trackers', undefined, { as: 'viewer' })).body);
    assertShape(AircraftResponse, (await w.request('GET', '/api/aircraft?active=1', undefined, { as: 'viewer' })).body);
    assertShape(PilotsResponse, (await w.request('GET', '/api/pilots?active=1', undefined, { as: 'viewer' })).body);
  });
});

// The write routes validate their requests with @wingbeat/core/api's request schemas, so
// these send exactly what the pages send: the bodies built by core's corrections helpers
// and the duty forms' bodies, through core's own API client, as the page's client sends
// them. The client is strict here, so each response must also parse with its schema.
describe('the requests the web sends, through the core client', async () => {
  const { createApiClient, ApiHttpError } = await importCore('api/client');
  const capi = await importCore('api/corrections');
  const dapi = await importCore('api/duty');
  const { getEditHistory } = await importCore('api/edit-history');
  const corrections = await importCore('corrections');
  const time = await importCore('time');
  const TZ = 'America/Anchorage';
  let client;
  before(() => { client = createApiClient({ baseUrl: 'http://localhost', fetch: () => w.adminFetch }); });

  // The flight form's fields for a flight from start to end.
  const fields = (start, end, over = {}) => ({
    date: time.unixToTzDateStr(TZ, start), dep: time.unixToTzTime(TZ, start), arr: time.unixToTzTime(TZ, end),
    origin: '', dest: '', aircraft: '', pilot: '', part: '135', pay: 'paid', remark: '', ...over,
  });
  const noCoords = () => [null, null];

  test('the flight form: a tracked flight’s correction with its pilot change, then Revert to tracker', async () => {
    const a = Math.floor(next() / 60) * 60;   // on a minute, as the form’s times are
    const fid = await trackerFlight(a, a + 3600);
    const orig = { tracker_id: 1, start_time: a, end_time: a + 3600, origin_label: null, destination_label: null, aircraft_tail: 'N1', pilot_id: 1 };
    const target = { tracked: true, orig };
    const base = await mark();
    const v = corrections.readFlightForm(TZ, fields(a, a + 3600, { remark: 'Checkride', pilot: '2', aircraft: 'N1', part: '91' }), target);
    const req = corrections.flightSaveRequest(v, target, { removed: false, baseHistoryId: base, coords: noCoords });
    const { entry } = await capi.saveFlightCorrection(client, req.body);
    assert.equal(entry.remark, 'Checkride');
    assert.equal(entry.part91, 1);
    assert.equal((await w.first('SELECT pilot_id FROM flights WHERE id = ?', fid)).pilot_id, 2);
    // Its history, as the form's "Last changed by …" reads it.
    const { history } = await getEditHistory(client, ['flight_corrections', 'flight_assignment'], '1/' + a, 2);
    assert.deepEqual(history.map(h => h.entity).sort(), ['flight_assignment', 'flight_corrections']);
    assert.deepEqual(await capi.deleteFlightCorrection(client, entry.id, await mark()), { ok: true });
    assert.equal(await correction(1, a), null);
  });

  test('the flight form: a manual flight added, edited against its base, then deleted', async () => {
    const s = Math.floor(next() / 60) * 60;
    const target = { tracked: false, entryId: null };
    const v = corrections.readFlightForm(TZ, fields(s, s + 1800, { pilot: '1', origin: 'PAKN', part: '91', pay: 'unpaid' }), target);
    const req = corrections.flightSaveRequest(v, target, { removed: false, baseHistoryId: await mark(), coords: () => [58.7, -157] });
    const { entry } = await capi.saveFlightCorrection(client, req.body);
    assert.deepEqual([entry.origin_label, entry.unpaid, entry.start_lat], ['PAKN', 1, 58.7]);
    const edit = { tracked: false, entryId: entry.id };
    const v2 = corrections.readFlightForm(TZ, fields(s, s + 2400, { pilot: '2' }), edit);
    const req2 = corrections.flightSaveRequest(v2, edit, { removed: false, baseHistoryId: await mark(), coords: noCoords });
    const updated = (await capi.updateManualFlight(client, req2.entryId, req2.body)).entry;
    assert.deepEqual([updated.pilot_id, updated.end_time - updated.start_time], [2, 2400]);
    assert.deepEqual(await capi.deleteFlightCorrection(client, entry.id, await mark()), { ok: true });
  });

  test('the flight editor’s bulk actions: Part 91, remove and restore, and aircraft/pilot', async () => {
    const a = next();
    const fid = await trackerFlight(a);
    const manual = (await w.request('POST', '/api/flight-corrections', { pilot_id: 1, start_time: next(), end_time: clock + 600 })).body.entry;
    const flights = [
      { id: fid, tracker_id: 1, start_time: a, end_time: a + 3600, edit: null },
      { id: 'm', tracker_id: null, start_time: manual.start_time, end_time: manual.end_time, edit: { entry: manual, original: {} } },
    ];
    assert.deepEqual(await capi.setFlightFlags(client, corrections.flightFlagsRequest(flights, { part91: true })), { ok: true });
    assert.equal((await correction(1, a)).part91, 1);
    await capi.setFlightFlags(client, corrections.flightFlagsRequest(flights, { excluded: true }));
    await capi.setFlightFlags(client, corrections.flightFlagsRequest(flights, { excluded: false }));
    assert.equal((await correction(1, a)).excluded, 0);
    const r = await capi.setFlightAssignment(client, corrections.flightAssignmentRequest(flights, { pilot_id: 2 }));
    assert.deepEqual(r, { ok: true, pilot_id: 2, pilot_name: 'Quinn' });
    assert.deepEqual(await capi.setFlightAssignment(client, corrections.flightAssignmentRequest(flights.slice(0, 1), { aircraft_tail: null })),
      { ok: true, aircraft_tail: null });
    // The flight editor's delete of corrections no flight has any more: no base.
    assert.deepEqual(await capi.deleteFlightCorrection(client, manual.id), { ok: true });
  });

  test('the day form: a duty day with an empty note, a rest range, then Clear', async () => {
    const days = ['2027-05-01', '2027-05-02'];
    const base = await mark();
    // The form's body: rest a boolean, note the field's text ('' when empty).
    assert.deepEqual(await dapi.putDutyDays(client, 1, { dates: days.slice(0, 1), duty_start: '07:00', duty_end: '15:00', rest: false, note: '', base_history_id: base }), { ok: true });
    assert.equal((await dutyDay(1, days[0])).note, null);
    await dapi.putDutyDays(client, 1, { dates: days, duty_start: null, duty_end: null, rest: true, note: 'Off', base_history_id: await mark() });
    assert.equal((await dutyDay(1, days[1])).rest, 1);
    assert.deepEqual(await dapi.clearDutyDays(client, 1, { dates: days, base_history_id: await mark() }), { ok: true });
    assert.equal(await dutyDay(1, days[0]), null);
  });

  test('the default-duty form: an entry, moved (replaces), and removed', async () => {
    const first = await dapi.putDefaultDuty(client, 2, { effective_date: '2027-06-01', duty_start: '08:00', duty_end: '17:00', base_history_id: await mark() });
    assert.ok(first.default_duties.some(d => d.effective_date === '2027-06-01'));
    const moved = await dapi.putDefaultDuty(client, 2, { effective_date: '2027-06-02', duty_start: null, duty_end: null,
      base_history_id: await mark(), replaces: '2027-06-01' });
    assert.deepEqual(moved.default_duties.filter(d => d.effective_date.startsWith('2027-06')),
      [{ effective_date: '2027-06-02', duty_start: null, duty_end: null }]);
    const after = await dapi.deleteDefaultDuty(client, 2, '2027-06-02', await mark());
    assert.ok(!after.default_duties.some(d => d.effective_date.startsWith('2027-06')));
  });

  test('Duty limits’ duty method: an entry, moved, and removed', async () => {
    await dapi.putDutyMethod(client, { effective_date: '2027-07-01', method: 'c', base_history_id: await mark() });
    const moved = await dapi.putDutyMethod(client, { effective_date: '2027-07-02', method: 'b', base_history_id: await mark(), replaces: '2027-07-01' });
    assert.deepEqual(moved.methods.filter(m => m.effective_date.startsWith('2027-07')), [{ effective_date: '2027-07-02', method: 'b' }]);
    const after = await dapi.deleteDutyMethod(client, '2027-07-02', await mark());
    assert.ok(!after.methods.some(m => m.effective_date.startsWith('2027-07')));
  });

  test('a save refused as a conflict throws with the server’s message and its conflict', async () => {
    const date = '2027-08-01';
    const base = await mark();
    await w.request('PUT', '/api/duty-days/1', { dates: [date], rest: true });
    await assert.rejects(dapi.putDutyDays(client, 1, { dates: [date], duty_start: null, duty_end: null, rest: false, note: '', base_history_id: base }),
      (e) => e instanceof ApiHttpError && e.status === 409 && /^Changed by Ada Admin/.test(e.message) && e.conflict.user_name === 'Ada Admin');
  });
});

describe('request validation', () => {
  test('a field of the wrong type is a 400 naming it', async () => {
    const r = await w.request('POST', '/api/flight-corrections', { pilot_id: 1, start_time: next(), end_time: clock + 60, remark: 5 });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /^remark: /);
    const ids = await w.request('PUT', '/api/flights/assignment', { flight_ids: ['1'], pilot_id: 1 });
    assert.equal(ids.status, 400);
    assert.match(ids.body.error, /^flight_ids\.0: /);
    const method = await w.request('PUT', '/api/duty-methods', { effective_date: '2027-09-01', method: 'x' });
    assert.equal(method.status, 400);
    assert.match(method.body.error, /^method: /);
    const days = await w.request('POST', '/api/duty-days/1/clear', { dates: '2027-09-01' });
    assert.match(days.body.error, /^dates: /);
  });

  test('unknown keys are dropped, not refused', async () => {
    const r = await w.request('POST', '/api/flight-corrections', { pilot_id: 1, start_time: next(), end_time: clock + 60, id: 999_999, updated_at: 1, extra: 'x' });
    assert.equal(r.status, 200);
    assert.notEqual(r.body.entry.id, 999_999);
    assert.notEqual(r.body.entry.updated_at, 1);
  });

  test('a body that isn’t JSON is a 400 with a JSON error', async () => {
    const r = await w.request('PUT', '/api/duty-days/1', '{"dates": [', { raw: true });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'Malformed JSON in request body');
  });

  test('the handlers’ own checks still apply', async () => {
    const r = await w.request('POST', '/api/flight-corrections/bulk', { flights: [], set: { part91: true } });
    assert.deepEqual([r.status, r.body.error], [400, 'flights must be a non-empty array']);
    const bad = await w.request('PUT', '/api/duty-days/1', { dates: ['2027-09-01'], duty_start: '25:00', duty_end: '26:00' });
    assert.deepEqual([bad.status, bad.body.error], [400, 'Duty times must be HH:MM']);
  });
});

// The settings route group and the groups Settings writes to (me, users, trackers,
// aircraft, pilots, overlays, settings, webhooks): each read's response shape, and each
// write as the settings modal, the aircraft info panel and the setup guide send it, through
// core's strict client.
describe('the settings modal’s requests, through the core client', async () => {
  const { createApiClient, ApiHttpError } = await importCore('api/client');
  const me = await importCore('api/me');
  const users = await importCore('api/users');
  const trackers = await importCore('api/trackers');
  const aircraft = await importCore('api/aircraft');
  const pilots = await importCore('api/pilots');
  const overlays = await importCore('api/overlays');
  const settings = await importCore('api/settings');
  const webhooks = await importCore('api/webhooks');
  let client;
  before(() => { client = createApiClient({ baseUrl: 'http://localhost', fetch: () => w.adminFetch }); });
  const refused = (status, message) => (e) => e instanceof ApiHttpError && e.status === status && e.serverError === message;

  test('me: the user, their devices renamed and revoked, a device link and the ping', async () => {
    const user = await me.getMe(client);
    assert.deepEqual([user.id, user.role], [1, 'admin']);
    await w.run("INSERT INTO sessions (user_id, token, token_hashed, device_name) VALUES (1, 'other-device', 0, 'Old phone')");
    const { sessions } = await me.getSessions(client);
    const other = sessions.find(s => s.device_name === 'Old phone');
    assert.deepEqual(await me.renameSession(client, other.id, { device_name: '  iPad  ' }), { ok: true });
    assert.equal((await w.first('SELECT device_name FROM sessions WHERE id = ?', other.id)).device_name, 'iPad');
    await me.renameSession(client, other.id, { device_name: '' });
    assert.equal((await w.first('SELECT device_name FROM sessions WHERE id = ?', other.id)).device_name, null);
    assert.deepEqual(await me.deleteSession(client, other.id), { ok: true });
    assert.match((await me.createDeviceLink(client)).url, /^\/join\/[0-9a-f]+$/);
    assert.deepEqual(await me.pingSession(client), { ok: true });
    await assert.rejects(me.deleteSession(client, other.id), refused(404, 'Session not found'));
  });

  test('users and invites: an invite created, listed and revoked; a user removed', async () => {
    const created = await users.createInvite(client, { name: 'Nia New', role: 'viewer' });
    assert.match(created.url, /^\/join\//);
    const { invites } = await users.getInvites(client);
    const invite = invites.find(i => i.invited_name === 'Nia New');
    assert.equal(invite.token, created.token);
    assert.deepEqual(await users.deleteInvite(client, invite.id), { ok: true });
    await w.run("INSERT INTO users (id, name, role) VALUES (30, 'Gone Soon', 'viewer')");
    assert.ok((await users.getUsers(client)).users.some(u => u.id === 30 && u.device_count === 0));
    assert.deepEqual(await users.deleteUser(client, 30), { ok: true });
    await assert.rejects(users.deleteUser(client, 1), refused(400, 'You cannot delete your own account'));
    await assert.rejects(users.createInvite(client, { name: 'X', role: 'owner' }), refused(400, 'role must be admin or viewer'));
  });

  test('users: linked to the pilot they are, which bootstrap’s me carries; one user per pilot', async () => {
    await w.run("INSERT INTO users (id, name, role) VALUES (31, 'Pat Pilot', 'viewer')");
    assert.equal((await me.getMe(client)).pilot_id, null);
    assert.deepEqual(await users.updateUser(client, 1, { pilot_id: 1 }), { ok: true });
    assert.equal((await me.getMe(client)).pilot_id, 1);
    assert.equal((await w.request('GET', '/api/bootstrap')).body.me.pilot_id, 1);
    assert.equal((await users.getUsers(client)).users.find(u => u.id === 1).pilot_id, 1);
    await assert.rejects(users.updateUser(client, 31, { pilot_id: 1 }), refused(409, 'That pilot is already linked to Ada Admin'));
    await assert.rejects(users.updateUser(client, 31, { pilot_id: 999 }), refused(404, 'Pilot not found'));
    await assert.rejects(users.updateUser(client, 999, { pilot_id: null }), refused(404, 'User not found'));
    await assert.rejects(users.updateUser(client, 31, {}), refused(400, 'Nothing to update'));
    // Relinking the same user to the same pilot is fine; unlinking frees the pilot.
    await users.updateUser(client, 1, { pilot_id: 1 });
    await users.updateUser(client, 1, { pilot_id: null });
    await users.updateUser(client, 31, { pilot_id: 1 });
    assert.equal((await me.getMe(client)).pilot_id, null);
    assert.equal((await w.request('PATCH', '/api/users/31', { pilot_id: null }, { as: 'viewer' })).status, 403);
    assert.deepEqual(await users.deleteUser(client, 31), { ok: true });
  });

  test('trackers: added, edited (assignment and access code), paused, its assignment carried over, then deleted', async () => {
    const added = await trackers.createTracker(client, { name: 'Three', type: 'inreach',
      source_url: 'https://share.garmin.com/Feed/Share/abc', credentials: { password: 'pw' }, assigned_aircraft: null, assigned_pilot: null });
    assert.equal(added.mapshare_url, 'https://share.garmin.com/abc');
    const s = next();
    await w.run('INSERT INTO flights (tracker_id, start_time, end_time) VALUES (?, ?, ?)', added.id, s, s + 600);
    assert.deepEqual(await trackers.getTrackerUnassigned(client, added.id), { without_aircraft: 1, without_pilot: 1 });
    const edited = await trackers.updateTracker(client, added.id, { name: 'Three', source_url: 'https://share.garmin.com/Feed/Share/abc',
      assigned_aircraft: 'N1', assigned_pilot: 1 });
    assert.deepEqual(edited, { ok: true, mapshare_url: 'https://share.garmin.com/abc' });
    assert.deepEqual(await trackers.applyTrackerAssignment(client, added.id, { aircraft: true, pilot: true }), { ok: true, flights: 1 });
    // Counted once each, whichever field each flight was missing, and only flights changed.
    for (const [tail, pilot] of [[null, 1], ['N1', null], [null, null]]) {
      const t = next();
      await w.run('INSERT INTO flights (tracker_id, start_time, end_time, aircraft_tail, pilot_id) VALUES (?, ?, ?, ?, ?)', added.id, t, t + 600, tail, pilot);
    }
    assert.deepEqual(await trackers.applyTrackerAssignment(client, added.id, { aircraft: true, pilot: true }), { ok: true, flights: 3 });
    assert.deepEqual(await trackers.applyTrackerAssignment(client, added.id, { aircraft: true, pilot: true }), { ok: true, flights: 0 });
    assert.deepEqual(await trackers.getTrackerUnassigned(client, added.id), { without_aircraft: 0, without_pilot: 0 });
    // A feed moved to another site without its access code drops the stored one.
    const moved = await trackers.updateTracker(client, added.id, { name: 'Three', source_url: 'https://example.org/feed' });
    assert.equal(moved.credentials_cleared, true);
    assert.deepEqual(await trackers.updateTracker(client, added.id, { active: false }), { ok: true, mapshare_url: 'https://example.org/feed' });
    // Its flights have no points to label them from, so they stay unlabeled.
    assert.deepEqual(await trackers.geocodeTracker(client, added.id), { ok: true, remaining: 4 });
    assert.deepEqual(await trackers.deleteTracker(client, added.id), { ok: true });
    await assert.rejects(trackers.testTrackerFeed(client, { source_url: 'http://example.com/feed' }), (e) => e.status === 400 && /^source_url: /.test(e.serverError));
    await assert.rejects(trackers.importTrackerHistory(client, added.id, '2026-01-01', null), refused(404, 'Tracker not found'));
  });

  test('aircraft: added, then the info panel’s saves (name, meter with its time, correction, schedule, hide)', async () => {
    assert.deepEqual(await aircraft.createAircraft(client, { tail_number: 'n77', name: null }), { ok: true });
    const save = (body) => aircraft.updateAircraft(client, 'N77', body);
    await save({ name: 'Beaver' });
    await save({ hobbs_time: 1234.5, hobbs_recorded_at: 1_780_000_000 });
    await save({ tach_time: 900, tach_recorded_at: null, tach_correction: 0.9 });
    await save({ maintenance_schedule: [{ id: 'x', name: 'Oil', schedule_type: 'hobbs', interval_hours: 50, last_done_value: 1200 }] });
    assert.deepEqual(await save({ active: false }), { ok: true });
    const row = (await aircraft.getAircraft(client)).aircraft.find(a => a.tail_number === 'N77');
    assert.deepEqual([row.name, row.hobbs_time, row.hobbs_recorded_at, row.tach_correction, row.active, row.maintenance_schedule.length],
      ['Beaver', 1234.5, 1_780_000_000, 0.9, 0, 1]);
    await assert.rejects(aircraft.updateAircraft(client, 'N404', { name: 'x' }), refused(404, 'Aircraft not found'));
  });

  test('pilots: added, renamed and hidden; the old default-duty fields are still pointed elsewhere', async () => {
    const { id } = await pilots.createPilot(client, { name: 'Rae' });
    assert.deepEqual(await pilots.updatePilot(client, id, { name: 'Rae R.' }), { ok: true });
    await pilots.updatePilot(client, id, { active: false });
    assert.deepEqual(await w.first('SELECT name, active FROM pilots WHERE id = ?', id), { name: 'Rae R.', active: 0 });
    await assert.rejects(pilots.updatePilot(client, id, { default_duty_start: '08:00' }),
      refused(400, 'Set the default duty with PUT /api/pilots/:id/default-duty'));
  });

  test('overlays: added, edited, listed, removed; the tile-metadata lookup’s refusal', async () => {
    const body = { label: 'Chart', url: 'https://example.com/{z}/{x}/{y}.png', attribution: null, max_zoom: null,
      default_enabled: true, default_enabled_by_basemap: { osm: false } };
    const { id } = await overlays.createOverlay(client, body);
    assert.deepEqual(await overlays.updateOverlay(client, id, { ...body, label: 'Chart 2', max_zoom: 11, default_enabled_by_basemap: null }), { ok: true });
    const ov = (await overlays.getOverlays(client)).overlays.find(o => o.id === id);
    assert.deepEqual([ov.label, ov.max_zoom, ov.default_enabled, ov.default_enabled_by_basemap], ['Chart 2', 11, 1, null]);
    assert.deepEqual(await overlays.deleteOverlay(client, id), { ok: true });
    await assert.rejects(overlays.updateOverlay(client, id, { label: 'x' }), refused(404, 'Overlay not found'));
    // A read refused with { error } carries it too.
    await assert.rejects(overlays.getTileMetadata(client, ''), refused(400, 'url is required'));
  });

  test('basemaps: added with a made key, edited, hidden, reordered, removed; vector ones go in vector_basemaps; the last shown raster one stays', async () => {
    const bm = await importCore('api/basemaps');
    const { getBootstrap } = await importCore('api/bootstrap');
    const seeded = (await bm.getBasemaps(client)).basemaps;
    assert.deepEqual(seeded.map(b => [b.key, b.kind, b.shown]), [['usgstopo', 'raster', 1]]);

    const imagery = await bm.createBasemap(client, { label: 'USGS Imagery Topo', url: 'https://example.com/{z}/{y}/{x}', max_zoom: 16, attribution: 'USGS' });
    assert.equal(imagery.key, 'usgsimagerytopo');
    // A second one with the same label gets a distinct key.
    const again = await bm.createBasemap(client, { label: 'USGS Imagery Topo', url: 'https://example.com/b/{z}/{y}/{x}' });
    assert.equal(again.key, 'usgsimagerytopo2');
    const vector = await bm.createBasemap(client, { label: 'Alaska', kind: 'vector', url: 'https://example.com/alaska.pmtiles' });

    let boot = await getBootstrap(client);
    assert.deepEqual(boot.basemaps.map(b => b.id), ['usgstopo', 'usgsimagerytopo', 'usgsimagerytopo2']);
    assert.deepEqual(boot.vector_basemaps, [{ id: 'alaska', label: 'Alaska', url: 'https://example.com/alaska.pmtiles', attribution: '', order: 3 }]);

    assert.deepEqual(await bm.updateBasemap(client, imagery.id, { label: 'Imagery', shown: false }), { ok: true });
    // A reorder lists every basemap once: a stale page's list is refused.
    await assert.rejects(bm.reorderBasemaps(client, { ids: [vector.id, again.id, 1] }), refused(409, 'The basemaps have changed since this page loaded them.'));
    await assert.rejects(bm.reorderBasemaps(client, { ids: [vector.id, again.id, imagery.id, imagery.id] }), refused(409, 'The basemaps have changed since this page loaded them.'));
    assert.deepEqual(await bm.reorderBasemaps(client, { ids: [vector.id, again.id, imagery.id, 1] }), { ok: true });
    const rows = (await bm.getBasemaps(client)).basemaps;
    assert.deepEqual(rows.map(b => [b.key, b.label, b.shown]),
      [['alaska', 'Alaska', 1], ['usgsimagerytopo2', 'USGS Imagery Topo', 1], ['usgsimagerytopo', 'Imagery', 0], ['usgstopo', 'USGS Topo', 1]]);
    boot = await getBootstrap(client);
    assert.deepEqual(boot.basemaps.map(b => b.id), ['usgsimagerytopo2', 'usgstopo']);
    // Each carries its place among the shown ones of both kinds, so the app can merge them.
    assert.deepEqual([...boot.basemaps, ...boot.vector_basemaps].map(b => [b.id, b.order]), [['usgsimagerytopo2', 1], ['usgstopo', 2], ['alaska', 0]]);

    // Validation, and what the API can't set.
    await assert.rejects(bm.createBasemap(client, { label: 'x', url: 'https://example.com/tiles' }), refused(400, 'url must include {z}, {x}, and {y} placeholders'));
    await assert.rejects(bm.createBasemap(client, { label: 'x', kind: 'vector', url: 'https://example.com/{z}/{x}/{y}.png' }), refused(400, 'url must be an https URL of a .pmtiles archive'));
    await assert.rejects(bm.createBasemap(client, { label: '', url: 'https://example.com/{z}/{x}/{y}' }), refused(400, 'label is required'));
    await assert.rejects(bm.updateBasemap(client, 9999, { label: 'x' }), refused(404, 'Basemap not found'));
    const smuggled = await w.request('POST', '/api/basemaps', { label: 'Sneaky', url: 'https://example.com/{z}/{x}/{y}', key: 'map' });
    assert.equal(smuggled.body.key, 'sneaky');

    // The last shown raster basemap can't be hidden, changed to vector or deleted.
    for (const row of (await bm.getBasemaps(client)).basemaps.filter(b => b.kind === 'raster' && b.key !== 'usgstopo')) {
      assert.deepEqual(await bm.deleteBasemap(client, row.id), { ok: true });
    }
    const topo = (await bm.getBasemaps(client)).basemaps.find(b => b.key === 'usgstopo');
    await assert.rejects(bm.updateBasemap(client, topo.id, { shown: false }), refused(409, 'The map needs at least one shown raster basemap'));
    await assert.rejects(bm.deleteBasemap(client, topo.id), refused(409, 'The map needs at least one shown raster basemap'));
    assert.deepEqual(await bm.deleteBasemap(client, vector.id), { ok: true });
    assert.equal((await w.request('POST', '/api/basemaps', { label: 'V', url: 'https://example.com/{z}/{x}/{y}' }, { as: 'viewer' })).status, 403);
  });

  test('settings: read, General’s save and the setup guide’s, and the duty records a timezone change would move', async () => {
    assert.deepEqual(await settings.patchSettings(client, { app_name: 'Seahawk', timezone: 'America/Anchorage', map_default_lat: 57.8,
      map_default_lng: -152.4, map_default_zoom: 9, gap_alert_minutes: 30 }), { ok: true });
    await settings.patchSettings(client, { setup_dismissed: '1' });
    await settings.patchSettings(client, { pushover_api_token: '' });
    const s = await settings.getSettings(client);
    assert.deepEqual([s.app_name, s.map_default_lat, s.setup_dismissed], ['Seahawk', '57.8', '1']);
    await w.run("DELETE FROM duty_days WHERE date LIKE '2031-%'");
    const before = await settings.getDutyRecordCounts(client);
    await w.request('PUT', '/api/duty-days/1', { dates: ['2031-01-01', '2031-01-02'], rest: true });
    const after = await settings.getDutyRecordCounts(client);
    assert.equal(after.duty_days, before.duty_days + 2);
    assert.equal(after.default_duties, (await w.first('SELECT COUNT(*) AS n FROM pilot_default_duty')).n);
    await assert.rejects(settings.patchSettings(client, { nope: 1 }), refused(400, 'Unknown setting key: nope'));
  });

  test('webhooks: a webhook and a Pushover target added, listed, paused and removed', async () => {
    const hook = await webhooks.createWebhook(client, { type: 'webhook', url: 'https://example.com/hook', label: null, events: ['takeoff', 'landing'] });
    const push = await webhooks.createWebhook(client, { type: 'pushover', pushover_user_key: 'ukey', label: 'Ops', events: ['gap'] });
    const { webhooks: list } = await webhooks.getWebhooks(client);
    assert.deepEqual(list.filter(h => h.id === hook.id || h.id === push.id).map(h => [h.type, h.url, h.events]),
      [['webhook', 'https://example.com/hook', '["takeoff","landing"]'], ['pushover', '', '["gap"]']]);
    assert.ok(list.every(h => !('pushover_user_key' in h)));
    assert.deepEqual(await webhooks.updateWebhook(client, hook.id, { active: false }), { ok: true });
    assert.deepEqual(await webhooks.deleteWebhook(client, hook.id), { ok: true });
    await webhooks.deleteWebhook(client, push.id);
    await assert.rejects(webhooks.createWebhook(client, { type: 'webhook', url: '', events: ['gap'] }), refused(400, 'url is required'));
  });

  test('as a viewer: their own devices, the overlays, and no admin reads', async () => {
    assert.equal((await w.request('GET', '/api/me/sessions', undefined, { as: 'viewer' })).status, 200);
    assert.equal((await w.request('GET', '/api/overlays', undefined, { as: 'viewer' })).status, 200);
    for (const path of ['/api/users', '/api/invites', '/api/settings', '/api/settings/duty-records', '/api/webhooks']) {
      assert.equal((await w.request('GET', path, undefined, { as: 'viewer' })).status, 403, path);
    }
  });
});

describe('request validation: the settings modal’s writes', () => {
  test('a field of the wrong type is a 400 naming it', async () => {
    const cases = [
      ['PATCH', '/api/me/sessions/1', { device_name: 5 }, /^device_name: /],
      ['PATCH', '/api/users/1', { pilot_id: '1' }, /^pilot_id: /],
      ['POST', '/api/invites', { name: 'A', role: 'viewer', expires_in_hours: '24' }, /^expires_in_hours: /],
      ['POST', '/api/trackers', { name: 'T', type: 'spot', source_url: 'https://example.com/x', assigned_pilot: 'one' }, /^assigned_pilot: /],
      ['PUT', '/api/trackers/1', { active: 'yes' }, /^active: /],
      ['POST', '/api/aircraft', { tail_number: 5 }, /^tail_number: /],
      ['PUT', '/api/aircraft/N1', { hobbs_correction: null }, /^hobbs_correction: /],
      ['PUT', '/api/pilots/1', { name: ['Pat'] }, /^name: /],
      ['POST', '/api/overlays', { label: 'L', url: 'https://e.com/{z}/{x}/{y}', default_enabled_by_basemap: { osm: 'on' } }, /^default_enabled_by_basemap\.osm: /],
      ['POST', '/api/basemaps', { label: 'L', url: 'https://e.com/{z}/{x}/{y}', kind: 'hex' }, /^kind: /],
      ['PUT', '/api/basemaps/order', { ids: 'all' }, /^ids: /],
      ['PATCH', '/api/settings', { app_name: ['x'] }, /^app_name: /],
      ['PATCH', '/api/settings', [1], /: /],
      ['POST', '/api/webhooks', { url: 'https://e.com', events: 'gap' }, /^events: /],
      ['PUT', '/api/webhooks/1', { active: 1 }, /^active: /],
    ];
    for (const [method, path, body, error] of cases) {
      const r = await w.request(method, path, body);
      assert.equal(r.status, 400, method + ' ' + path);
      assert.match(r.body.error, error, method + ' ' + path);
    }
  });

  test('the handlers’ own checks still apply', async () => {
    const tracker = await w.request('POST', '/api/trackers', { name: 'T', source_url: 'https://example.com/x' });
    assert.deepEqual([tracker.status, tracker.body.error], [400, 'name, type, and source_url are required']);
    const overlay = await w.request('POST', '/api/overlays', { label: 'L', url: 'https://e.com/tiles' });
    assert.deepEqual([overlay.status, overlay.body.error], [400, 'url must include {z}, {x}, and {y} placeholders']);
    const tz = await w.request('PATCH', '/api/settings', { timezone: 'Mars/Olympus' });
    assert.deepEqual([tz.status, tz.body.error], [400, 'timezone must be a valid IANA time zone']);
    const name = await w.request('PATCH', '/api/me/sessions/1', { device_name: 'x'.repeat(61) });
    assert.deepEqual([name.status, name.body.error], [400, 'device_name must be 1-60 characters']);
  });
});

describe('the regions and named-points requests, through the core client', async () => {
  const { createApiClient, ApiHttpError } = await importCore('api/client');
  const regions = await importCore('api/regions');
  const points = await importCore('api/named-points');
  let client;
  before(() => { client = createApiClient({ baseUrl: 'http://localhost', fetch: () => w.adminFetch }); });
  const refused = (status, message) => (e) => e instanceof ApiHttpError && e.status === status && e.serverError === message;
  const square = (lon, lat) => ({ type: 'Polygon', coordinates: [[[lon, lat], [lon + 1, lat], [lon + 1, lat + 1], [lon, lat]]] });

  test('regions: the editor’s save (added, then renamed and redrawn), the list, a delete; Settings’ import replaces them all', async () => {
    const { id } = await regions.createRegion(client, { name: 'Bay', geojson: square(-152, 57) });
    assert.deepEqual(await regions.updateRegion(client, id, { name: 'Home Base: Bay', geojson: square(-153, 57) }), { ok: true });
    const listed = (await regions.getRegions(client)).features.find(f => f.properties.id === id);
    assert.deepEqual([listed.properties.Name, listed.geometry], ['Home Base: Bay', square(-153, 57)]);
    assert.deepEqual(await regions.deleteRegion(client, id), { ok: true });
    await assert.rejects(regions.updateRegion(client, id, { name: 'x' }), refused(404, 'Not found'));
    // Name or name; a feature without one is skipped, and keys the import doesn't read are dropped.
    assert.deepEqual(await regions.importRegions(client, { type: 'FeatureCollection', name: 'export', features: [
      { type: 'Feature', properties: { Name: 'North' }, geometry: square(-150, 58) },
      { type: 'Feature', properties: { name: 'South' }, geometry: square(-150, 56) },
      { type: 'Feature', properties: null, geometry: square(-150, 54) },
    ] }), { ok: true });
    assert.deepEqual((await regions.getRegions(client)).features.map(f => f.properties.Name), ['North', 'South']);
  });

  test('named points: added, renamed (its radius kept), its radius cleared, listed, deleted; the import', async () => {
    const created = await points.createNamedPoint(client, { name: 'Lodge', lat: 57.5, lon: -153.4, max_km: 2 });
    assert.deepEqual(created, { id: created.id, name: 'Lodge', lat: 57.5, lon: -153.4, max_km: 2 });
    await points.updateNamedPoint(client, created.id, { name: 'Bear Lodge' });
    assert.deepEqual(await w.first('SELECT name, max_km FROM named_points WHERE id = ?', created.id), { name: 'Bear Lodge', max_km: 2 });
    await points.updateNamedPoint(client, created.id, { name: 'Bear Lodge', max_km: null });
    const listed = (await points.getNamedPoints(client)).features.find(f => f.properties.id === created.id);
    assert.deepEqual([listed.properties, listed.geometry.coordinates], [{ id: created.id, name: 'Bear Lodge', maxKm: null }, [-153.4, 57.5]]);
    assert.deepEqual(await points.deleteNamedPoint(client, created.id), { ok: true });
    await assert.rejects(points.deleteNamedPoint(client, created.id), refused(404, 'Not found'));
    assert.deepEqual(await points.importNamedPoints(client, { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { name: 'Strip', maxKm: 1.5 }, geometry: { type: 'Point', coordinates: [-152, 57] } },
      { type: 'Feature', properties: { name: 'No point' }, geometry: null },
    ] }), { ok: true });
    assert.deepEqual((await points.getNamedPoints(client)).features.map(f => [f.properties.name, f.properties.maxKm]), [['Strip', 1.5]]);
  });

  test('as a viewer: both lists, and no writes', async () => {
    for (const path of ['/api/regions', '/api/named-points']) {
      assert.equal((await w.request('GET', path, undefined, { as: 'viewer' })).status, 200, path);
      assert.equal((await w.request('POST', path, { name: 'x' }, { as: 'viewer' })).status, 403, path);
    }
  });
});

describe('request validation: the regions and named-points writes', () => {
  test('a field of the wrong type is a 400 naming it', async () => {
    const cases = [
      ['POST', '/api/regions', { name: 5, geojson: {} }, /^name: /],
      ['PUT', '/api/regions/1', { name: ['x'] }, /^name: /],
      ['POST', '/api/regions/import', { type: 'FeatureCollection', features: {} }, /^features: /],
      ['POST', '/api/named-points', { name: 'P', lat: '57', lon: -153 }, /^lat: /],
      ['PUT', '/api/named-points/1', { max_km: '2' }, /^max_km: /],
      ['POST', '/api/named-points/import', { type: 'FeatureCollection', features: [5] }, /^features\.0: /],
    ];
    for (const [method, path, body, error] of cases) {
      const r = await w.request(method, path, body);
      assert.equal(r.status, 400, method + ' ' + path);
      assert.match(r.body.error, error, method + ' ' + path);
    }
  });

  test('the handlers’ own checks still apply', async () => {
    const checks = [
      ['POST', '/api/regions', { name: '', geojson: {} }, 'name required'],
      ['POST', '/api/regions', { name: 'R' }, 'geojson required'],
      ['PUT', '/api/regions/1', { name: '' }, 'Nothing to update'],
      ['POST', '/api/regions/import', { type: 'Feature', features: [] }, 'Expected a GeoJSON FeatureCollection'],
      ['POST', '/api/named-points', { name: 'P', lat: 57 }, 'lat and lon are required'],
      ['POST', '/api/named-points', { lat: 57, lon: -153 }, 'name is required'],
      ['PUT', '/api/named-points/1', {}, 'Nothing to update'],
      ['POST', '/api/named-points/import', { features: [] }, 'Expected a GeoJSON FeatureCollection'],
    ];
    for (const [method, path, body, error] of checks) {
      const r = await w.request(method, path, body);
      assert.deepEqual([r.status, r.body.error], [400, error], method + ' ' + path + ' ' + JSON.stringify(body));
    }
  });
});

// The routes only the app calls, through core's strict client as the app will call them:
// no cookie, and the paired session's token as a bearer afterwards.
describe('the app’s requests, through the core client', async () => {
  const { createApiClient, ApiHttpError } = await importCore('api/client');
  const app = await importCore('api/app');
  const me = await importCore('api/me');
  const { getBootstrap } = await importCore('api/bootstrap');
  const version = await importCore('api/version');
  const client = (auth, headers) => createApiClient({ baseUrl: 'http://localhost', fetch: () => w.fetch, auth, headers });
  const deviceLink = async () => (await w.request('POST', '/api/me/device-link')).body.url.replace('/join/', '');

  test('pair: a device link for a session token that works as a bearer', async () => {
    const link = await deviceLink();
    const paired = await app.pair(client(), { token: link, device_name: 'Test phone' });
    assert.deepEqual([paired.me.id, paired.me.device_name], [1, 'Test phone']);
    const user = await me.getMe(client({ kind: 'bearer', token: paired.token }));
    assert.equal(user.session_id, paired.me.session_id);
    await assert.rejects(app.pair(client(), { token: link }),
      (e) => e instanceof ApiHttpError && e.status === 410 && e.serverError === 'This sign-in link has already been used.');
  });

  test('deleteMe: an invited account deletes itself, and its bearer is signed out', async () => {
    const { token: invite } = (await w.request('POST', '/api/invites', { name: 'Short Stay', role: 'viewer' })).body;
    const { token } = await app.pair(client(), { token: invite });
    const asApp = client({ kind: 'bearer', token });
    assert.deepEqual(await me.deleteMe(asApp), { ok: true });
    await assert.rejects(me.getMe(asApp), (e) => e instanceof ApiHttpError && e.status === 401);
  });

  test('the version handshake: bootstrap’s levels, and X-Wingbeat-App recorded only when it changes', async () => {
    const { token, me: { session_id } } = await app.pair(client(), { token: await deviceLink() });
    const appVersion = async () => (await w.first('SELECT app_version FROM sessions WHERE id = ?', session_id)).app_version;
    const settled = async (want) => {
      for (const deadline = Date.now() + 5000; await appVersion() !== want && Date.now() < deadline;) await new Promise(res => setTimeout(res, 50));
      return appVersion();
    };
    const asApp = (runtime) => client({ kind: 'bearer', token }, { [version.APP_VERSION_HEADER]: version.appVersionHeaderValue(runtime) });

    // The settings every page gets, and none of the others (gap alerts, the Pushover token).
    const instance = { app_name: 'Handshake Air', timezone: 'America/Denver', map_default_lat: 40.5, map_default_lng: -105.25, map_default_zoom: 9 };
    const before = (await w.request('GET', '/api/settings')).body;
    assert.equal((await w.request('PATCH', '/api/settings', { ...instance, pushover_api_token: 'secret-token' })).status, 200);
    let boot;
    try {
      boot = await getBootstrap(asApp('r1'));
    } finally {
      // The later tests run in the settings they had before.
      const defaults = { app_name: 'Wingbeat', timezone: 'UTC', map_default_lat: 30, map_default_lng: 0, map_default_zoom: 2, pushover_api_token: '' };
      const restore = Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, before[k] ?? v]));
      assert.equal((await w.request('PATCH', '/api/settings', restore)).status, 200);
    }
    assert.deepEqual([boot.api_version, boot.min_client_level], [version.API_VERSION, version.MIN_CLIENT_LEVEL]);
    // This instance has no EMAIL binding, so it sends no email.
    assert.deepEqual(boot.instance, { ...instance, email: false });
    assert.equal(await settled('level=1; runtime=r1'), 'level=1; runtime=r1');
    await me.getMe(asApp('r2'));
    assert.equal(await settled('level=1; runtime=r2'), 'level=1; runtime=r2');
    // Unchanged, it isn't rewritten (a trigger counts the writes); a request without it (or
    // with a blank one) leaves the last one.
    await w.run('CREATE TABLE app_version_writes (session_id INTEGER)');
    await w.run(`CREATE TRIGGER app_version_writes_au AFTER UPDATE OF app_version ON sessions
      BEGIN INSERT INTO app_version_writes VALUES (NEW.id); END`);
    try {
      await me.getMe(asApp('r2'));
      await me.getMe(client({ kind: 'bearer', token }));
      await me.getMe(client({ kind: 'bearer', token }, { [version.APP_VERSION_HEADER]: '  ' }));
      assert.equal(await appVersion(), 'level=1; runtime=r2');
      // A change after them, rather than a sleep, gives their writes (if any) time to land:
      // the trigger's count is then this change's one write.
      await me.getMe(asApp('r3'));
      await settled('level=1; runtime=r3');
      assert.equal((await w.first('SELECT COUNT(*) AS n FROM app_version_writes')).n, 1);
    } finally {
      await w.run('DROP TRIGGER app_version_writes_au');
      await w.run('DROP TABLE app_version_writes');
    }
    await me.getMe(client({ kind: 'bearer', token }, { [version.APP_VERSION_HEADER]: 'x'.repeat(150) }));
    assert.equal(await settled('x'.repeat(version.MAX_APP_VERSION_LENGTH)), 'x'.repeat(version.MAX_APP_VERSION_LENGTH));
  });
});

// App push (migration 0006): a session's device and subscriptions (0011), through core's
// client as the app calls them.
describe('push devices and subscriptions, through the core client', async () => {
  const { createApiClient, ApiHttpError } = await importCore('api/client');
  const app = await importCore('api/app');
  const me = await importCore('api/me');
  const push = await importCore('api/push');
  const paired = async () => {
    const link = (await w.request('POST', '/api/me/device-link')).body.url.replace('/join/', '');
    const { token, me: { session_id } } = await app.pair(createApiClient({ baseUrl: 'http://localhost', fetch: () => w.fetch }), { token: link });
    return { session_id, client: createApiClient({ baseUrl: 'http://localhost', fetch: () => w.fetch, auth: { kind: 'bearer', token } }) };
  };
  const devices = (session) => w.all('SELECT kind, endpoint FROM push_devices WHERE session_id = ? ORDER BY id', session);

  test('registerPushDevice: one token per session, the same one again a no-op; signing out drops it', async () => {
    const { session_id, client } = await paired();
    const first = await push.registerPushDevice(client, { kind: 'expo', token: 'ExponentPushToken[a]' });
    assert.deepEqual(await push.registerPushDevice(client, { kind: 'expo', token: 'ExponentPushToken[a]' }), first);
    assert.deepEqual(await devices(session_id), [{ kind: 'expo', endpoint: 'ExponentPushToken[a]' }]);
    // A reinstall's new token replaces it.
    await push.registerPushDevice(client, { kind: 'expo', token: 'ExponentPushToken[b]' });
    assert.deepEqual(await devices(session_id), [{ kind: 'expo', endpoint: 'ExponentPushToken[b]' }]);
    await me.deleteSession(client, session_id);
    assert.deepEqual(await devices(session_id), []);
  });

  test('push subscriptions: replaced as a set, an unknown tracker refused, alerts only for every tracker', async () => {
    const { client } = await paired();
    const subs = [{ tracker_id: 2, event: 'landing' }, { tracker_id: null, event: 'takeoff' }, { tracker_id: null, event: 'alerts' }, { tracker_id: 2, event: 'landing' }];
    const stored = [{ tracker_id: null, event: 'alerts' }, { tracker_id: 2, event: 'landing' }, { tracker_id: null, event: 'takeoff' }];
    assert.deepEqual(await push.setPushSubscriptions(client, { subscriptions: subs }), { subscriptions: stored });
    assert.deepEqual(await push.getPushSubscriptions(client), { subscriptions: stored });
    await assert.rejects(push.setPushSubscriptions(client, { subscriptions: [{ tracker_id: 99, event: 'gap' }] }),
      (e) => e instanceof ApiHttpError && e.status === 404);
    await assert.rejects(push.setPushSubscriptions(client, { subscriptions: [{ tracker_id: 1, event: 'alerts' }] }),
      (e) => e instanceof ApiHttpError && e.status === 400);
    assert.deepEqual(await push.getPushSubscriptions(client), { subscriptions: stored });
    assert.deepEqual(await push.setPushSubscriptions(client, { subscriptions: [] }), { subscriptions: [] });
  });

  test("each of a user's devices has its own subscriptions, gone when it's signed out", async () => {
    const [one, two] = [await paired(), await paired()];
    const gap = { subscriptions: [{ tracker_id: null, event: 'gap' }] };
    const landing = { subscriptions: [{ tracker_id: 2, event: 'landing' }] };
    await push.setPushSubscriptions(one.client, gap);
    assert.deepEqual(await push.getPushSubscriptions(two.client), { subscriptions: [] });
    await push.setPushSubscriptions(two.client, landing);
    assert.deepEqual(await push.getPushSubscriptions(one.client), gap);
    await me.deleteSession(one.client, one.session_id);
    assert.deepEqual(await w.all('SELECT * FROM push_session_subscriptions WHERE session_id = ?', one.session_id), []);
    assert.deepEqual(await push.getPushSubscriptions(two.client), landing);
  });

  test("migration 0011 gives each app session its user's subscriptions, and web ones none", async () => {
    const copy = splitSql(repoFile('migrations/0011_push_session_subscriptions.sql'))
      .filter((s) => /^INSERT/.test(s.trim()));
    assert.equal(copy.length, 1);
    // The table it copies from, as 0006 made it (0012 dropped it).
    const createUserSubscriptions = splitSql(repoFile('migrations/0006_push.sql'))
      .filter((s) => /^CREATE TABLE IF NOT EXISTS push_subscriptions\b/.test(s.trim()));
    assert.equal(createUserSubscriptions.length, 1);
    // Its own database, so the recreated table can't reach the other tests.
    const w2 = await startWorker();
    try {
      await w2.run(createUserSubscriptions[0]);
      await w2.run("INSERT INTO trackers (id, name, type, source_url) VALUES (2, 'Two', 'spot', 'https://example.com/2')");
      await w2.run("INSERT INTO users (id, name, role) VALUES (9001, 'Office', 'viewer'), (9002, 'Other', 'viewer')");
      await w2.run(`INSERT INTO sessions (id, user_id, token, app_version) VALUES
        (9001, 9001, 't1', 'level=1; runtime=r'), (9002, 9001, 't2', NULL), (9003, 9001, 't3', NULL), (9004, 9002, 't4', 'level=1; runtime=r')`);
      await w2.run("INSERT INTO push_devices (session_id, kind, endpoint) VALUES (9002, 'expo', 'ExponentPushToken[backfill]')");
      await w2.run("INSERT INTO push_subscriptions (user_id, tracker_id, event) VALUES (9001, NULL, 'alerts'), (9001, 2, 'gap')");
      await w2.run(copy[0]);
      assert.deepEqual(await w2.all('SELECT session_id, tracker_id, event FROM push_session_subscriptions WHERE session_id > 9000 ORDER BY session_id, event'), [
        { session_id: 9001, tracker_id: null, event: 'alerts' }, { session_id: 9001, tracker_id: 2, event: 'gap' },
        { session_id: 9002, tracker_id: null, event: 'alerts' }, { session_id: 9002, tracker_id: 2, event: 'gap' },
      ]);
    } finally {
      await w2.dispose();
    }
  });

  test('after migration 0012: no push_subscriptions or basemaps.tile_proxy, and subscriptions indexed by tracker', async () => {
    assert.deepEqual(await w.all("SELECT name FROM sqlite_master WHERE name = 'push_subscriptions'"), []);
    assert.ok(!(await w.all('PRAGMA table_info(basemaps)')).some((c) => c.name === 'tile_proxy'));
    // subscribedDevices' fan-out (src/app-push.ts), and a deleted tracker's cascade.
    for (const sql of [
      `SELECT DISTINCT d.id, d.endpoint, d.time_sensitive FROM push_devices d
       JOIN push_session_subscriptions ps ON ps.session_id = d.session_id
       WHERE d.kind = 'expo' AND ps.event = 'gap' AND (ps.tracker_id IS NULL OR ps.tracker_id = 2)`,
      'DELETE FROM push_session_subscriptions WHERE tracker_id = 2',
    ]) {
      const plan = await w.all('EXPLAIN QUERY PLAN ' + sql);
      assert.ok(plan.some((r) => r.detail.includes('INDEX push_session_subscriptions_tracker')), JSON.stringify(plan));
    }
  });

  test('request validation', async () => {
    for (const [method, url, body] of [
      ['POST', '/api/me/push-devices', { kind: 'web', token: 'x' }],
      ['POST', '/api/me/push-devices', { kind: 'expo', token: '' }],
      ['PUT', '/api/me/push-subscriptions', { subscriptions: [{ tracker_id: null, event: 'everything' }] }],
      ['PUT', '/api/me/push-subscriptions', { subscriptions: [{ tracker_id: 1.5, event: 'gap' }] }],
    ]) assert.equal((await w.request(method, url, body)).status, 400, url + ' ' + JSON.stringify(body));
  });

  test('deleting the account deletes its subscriptions and devices', async () => {
    const { token: invite } = (await w.request('POST', '/api/invites', { name: 'Push Viewer', role: 'viewer' })).body;
    const { token, me: { id, session_id } } = await app.pair(createApiClient({ baseUrl: 'http://localhost', fetch: () => w.fetch }), { token: invite });
    const client = createApiClient({ baseUrl: 'http://localhost', fetch: () => w.fetch, auth: { kind: 'bearer', token } });
    await push.registerPushDevice(client, { kind: 'expo', token: 'ExponentPushToken[gone]' });
    await push.setPushSubscriptions(client, { subscriptions: [{ tracker_id: null, event: 'gap' }] });
    await me.deleteMe(client);
    assert.deepEqual([await devices(session_id), await w.all('SELECT * FROM push_session_subscriptions WHERE session_id = ?', session_id)], [[], []]);
  });
});

// Every compat snapshot (packages/core/src/api/compat/<level>.ts, one per supported client
// API level), against the routes' real responses: a server change that would break an app
// still on an older level fails here. A level's new file joins by itself; a route it lists
// that nothing below calls fails until a call is added.
describe('compat snapshots: the app’s routes, against every supported level', async () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../packages/core/src/api/compat');
  const levels = readdirSync(dir).filter(f => /^\d+\.ts$/.test(f)).map(f => f.replace('.ts', '')).sort((a, b) => a - b);
  const snapshots = await Promise.all(levels.map(level => importCore('api/compat/' + level)));

  test('the version constants agree with the levels that have snapshots', async () => {
    const version = await importCore('api/version');
    assert.equal(version.MIN_CLIENT_LEVEL, Number(levels[0]));
    assert.equal(version.API_VERSION, Number(levels.at(-1)));
    assert.ok(version.CLIENT_API_LEVEL >= version.MIN_CLIENT_LEVEL && version.CLIENT_API_LEVEL <= version.API_VERSION);
  });

  test('each listed route’s responses parse with each level’s schema', async () => {
    assert.ok(levels.length > 0);
    /** Real responses by '<METHOD> <route>', as the snapshots key them. */
    const seen = new Map();
    const call = async (route, url, body, opts) => {
      const r = await w.request(route.split(' ')[0], url, body, opts);
      assert.equal(r.status, 200, route + ' ' + JSON.stringify(r.body));
      seen.set(route, [...(seen.get(route) ?? []), r.body]);
      return r.body;
    };

    // Pairing, and the account a bearer deletes.
    const link = (await w.request('POST', '/api/me/device-link')).body.url.replace('/join/', '');
    await call('POST /api/app/pair', '/api/app/pair', { token: link, device_name: 'Compat phone' }, { as: null });
    const { token: invite } = (await w.request('POST', '/api/invites', { name: 'Compat Stay', role: 'viewer' })).body;
    const { token } = await call('POST /api/app/pair', '/api/app/pair', { token: invite }, { as: null });
    await call('DELETE /api/me', '/api/me', undefined, { as: null, headers: { authorization: 'Bearer ' + token } });
    await call('GET /api/bootstrap', '/api/bootstrap');
    await call('GET /api/bootstrap', '/api/bootstrap', undefined, { as: 'viewer' });
    await call('GET /api/me', '/api/me');
    await call('GET /api/me/sessions', '/api/me/sessions');
    await call('POST /api/me/ping', '/api/me/ping');
    await call('POST /api/me/push-devices', '/api/me/push-devices', { kind: 'expo', token: 'ExponentPushToken[compat]' });
    await call('PUT /api/me/push-subscriptions', '/api/me/push-subscriptions', { subscriptions: [{ tracker_id: 1, event: 'gap' }, { tracker_id: null, event: 'alerts' }] });
    await call('GET /api/me/push-subscriptions', '/api/me/push-subscriptions');
    await call('PUT /api/me/push-subscriptions', '/api/me/push-subscriptions', { subscriptions: [] });

    // Live and Flights: a tracked flight with its points, a correction and a manual flight.
    const t = next();
    const fid = await trackerFlight(t, t + 1800);
    for (const [time, v] of [[t, 60], [t + 1800, 10]]) {
      const pid = (await w.run('INSERT INTO points (garmin_time, lat, lon, velocity_kmh, tracker_id) VALUES (?, 58, -154, ?, 1) RETURNING id', time, v)).results[0].id;
      await w.run('INSERT INTO point_flights (point_id, flight_id) VALUES (?, ?)', pid, fid);
    }
    const complete = await call('GET /api/flights/complete', '/api/flights/complete?tracker=1');
    await call('GET /api/flights/complete', '/api/flights/complete?tracker=1&since=' + complete.last_modified_at);
    await call('GET /api/flights/complete', '/api/flights/complete?tracker=999');
    const m = await mark();
    await call('POST /api/flight-corrections', '/api/flight-corrections', { tracker_id: 1, flight_start_time: t, remark: 'Compat' });
    const { entry: manual } = await call('POST /api/flight-corrections', '/api/flight-corrections',
      { pilot_id: 1, start_time: next(), end_time: clock + 600 });
    await call('PUT /api/flight-corrections/:id', '/api/flight-corrections/' + manual.id,
      { pilot_id: 2, start_time: manual.start_time, end_time: manual.end_time + 600 });
    await call('POST /api/flight-corrections/bulk', '/api/flight-corrections/bulk',
      { flights: [{ tracker_id: 1, flight_start_time: t }, { entry_id: manual.id }], set: { part91: true } });
    await call('PUT /api/flights/assignment', '/api/flights/assignment', { flight_ids: [fid], entry_ids: [manual.id], pilot_id: 2 });
    await call('GET /api/flight-corrections', '/api/flight-corrections');
    await call('GET /api/flight-corrections', '/api/flight-corrections?since=' + m);
    await call('DELETE /api/flight-corrections/:id', '/api/flight-corrections/' + manual.id);

    // The duty log.
    await call('PUT /api/duty-days/:pilot', '/api/duty-days/1', { dates: ['2028-03-01'], duty_start: '07:00', duty_end: '15:00', note: 'Compat' });
    await call('PUT /api/duty-days/:pilot', '/api/duty-days/1', { dates: ['2028-03-02'], rest: true });
    await call('PUT /api/pilots/:id/default-duty', '/api/pilots/1/default-duty', { effective_date: '2028-03-01', duty_start: '08:00', duty_end: '17:00' });
    await call('GET /api/duty-days', '/api/duty-days?pilot=1');
    await call('GET /api/duty-days', '/api/duty-days?pilot=999');
    await call('GET /api/duty-methods', '/api/duty-methods');
    await call('POST /api/duty-days/:pilot/clear', '/api/duty-days/1/clear', { dates: ['2028-03-01', '2028-03-02'] });
    await call('DELETE /api/pilots/:id/default-duty/:date', '/api/pilots/1/default-duty/2028-03-01');

    levels.forEach((level, i) => {
      for (const [route, schema] of Object.entries(snapshots[i].responses)) {
        assert.ok(seen.has(route), `level ${level} lists ${route}, which this test doesn’t call`);
        for (const body of seen.get(route)) assertShape(schema, body);
      }
    });
  });
});

// Email sign-in, email invites and users' addresses (docs/mobile-app-plan.md, "Email sign-in,
// email invites and finding your instance"), on a Worker of their own that has an EMAIL
// binding: test/worker.mjs's stub records each message in test_sent_emails.
describe('email: sign-in, invites and addresses', async () => {
  const { createApiClient, ApiHttpError } = await importCore('api/client');
  const me = await importCore('api/me');
  const users = await importCore('api/users');
  const { getBootstrap } = await importCore('api/bootstrap');
  let e;
  before(async () => { e = await startWorker({ email: true }); });
  after(() => e?.dispose());
  const refused = (status, message) => (err) => err instanceof ApiHttpError && err.status === status && err.serverError === message;

  /** A core client signed in with this session token (a page's cookie). */
  const clientAs = (token) => createApiClient({
    baseUrl: 'http://localhost',
    fetch: () => (url, init = {}) => e.fetch(url, { ...init, headers: { ...init.headers, cookie: 'session=' + token } }),
  });
  let admin;
  before(() => { admin = clientAs('test-admin-session'); });

  /**
   * The messages sent since the last call (all of them, the first time), once there are at
   * least n: POST /login sends after its response (waitUntil).
   */
  let seen = 0;
  async function sent(n = 0) {
    for (let waited = 0; ; waited += 20) {
      const rows = await e.all('SELECT * FROM sqlite_master WHERE name = ?', 'test_sent_emails');
      const mail = rows.length ? await e.all('SELECT * FROM test_sent_emails WHERE id > ? ORDER BY id', seen) : [];
      if (mail.length >= n || waited >= 3000) {
        if (mail.length) seen = mail.at(-1).id;
        return mail;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  /** That /login sent nothing: it would have within this wait. */
  const sentNothing = async () => {
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(await sent(), []);
  };
  const linkIn = (mail) => /\/join\/([0-9a-f]{64})/.exec(mail.text)[1];
  const codeIn = (mail) => /: (\d{6})\b/.exec(mail.text)[1];
  /** A form POST as a signed-out browser (or as `cookie`). */
  const form = (path, fields, cookie) => e.request('POST', path, new URLSearchParams(fields).toString(), {
    as: null, raw: true, headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  });
  const sessionOf = (res) => /session=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1];
  /** A user with these confirmed addresses; returns their id. */
  let nextUser = 100;
  async function userWith(name, ...emails) {
    const id = nextUser++;
    await e.run("INSERT INTO users (id, name, role) VALUES (?, ?, 'viewer')", id, name);
    for (const email of emails) await e.run('INSERT INTO user_emails (user_id, email) VALUES (?, ?)', id, email);
    return id;
  }

  test('bootstrap says the instance sends email; /login shows the email form', async () => {
    assert.equal((await getBootstrap(admin)).instance.email, true);
    const page = await e.request('GET', '/login', undefined, { as: null });
    assert.match(page.body, /action="\/login"/);
  });

  test('/login: the same answer with or without an account; the code signs this browser in, once', async () => {
    const id = await userWith('Lee Login', 'lee@example.com');
    await sent();
    const unknown = await form('/login', { email: 'nobody@example.com' });
    assert.equal(unknown.status, 200);
    await sentNothing();

    const known = await form('/login', { email: '  Lee@Example.com ' });
    assert.equal(known.status, 200);
    // The page can't tell the two apart (besides the address it repeats).
    assert.equal(known.body.replaceAll('lee@example.com', 'X'), unknown.body.replaceAll('nobody@example.com', 'X'));
    const [mail] = await sent(1);
    assert.deepEqual([mail.to, mail.from_email, mail.from_name], ['lee@example.com', 'accounts@wingbeat.test', 'Wingbeat Accounts']);
    assert.match(mail.text, /localhost/);
    assert.match(mail.text, /for 15 minutes/);
    const code = codeIn(mail);
    assert.ok(mail.subject.includes(code));

    const signedIn = await form('/login/code', { email: 'lee@example.com', code });
    assert.equal(signedIn.status, 303);
    assert.equal(signedIn.headers.get('location'), '/');
    assert.equal((await me.getMe(clientAs(sessionOf(signedIn)))).id, id);
    // Used: the same code again, or the email's link, signs nothing in.
    assert.equal((await form('/login/code', { email: 'lee@example.com', code })).status, 400);
    assert.equal((await e.request('POST', '/join/' + linkIn(mail), undefined, { as: null })).status, 410);
  });

  test('/login: the email’s link signs in the browser that opens it', async () => {
    const id = await userWith('Lin Link', 'lin@example.com');
    await sent();
    await form('/login', { email: 'lin@example.com' });
    const [mail] = await sent(1);
    const page = await e.request('GET', '/join/' + linkIn(mail), undefined, { as: null });
    assert.match(page.body, /Sign in to .* as <strong>Lin Link<\/strong>\?/);
    const opened = await e.request('POST', '/join/' + linkIn(mail), undefined, { as: null });
    assert.equal(opened.status, 302);
    assert.equal((await me.getMe(clientAs(sessionOf(opened)))).id, id);
  });

  test('/login/code: 5 wrong codes use the token up, even sent at once', async () => {
    await userWith('Gus Guess', 'gus@example.com');
    await sent();
    await form('/login', { email: 'gus@example.com' });
    const [mail] = await sent(1);
    const wrong = codeIn(mail) === '000000' ? '111111' : '000000';
    const token = () => e.first('SELECT used, attempts FROM invite_tokens WHERE token = ?', linkIn(mail));
    for (let i = 0; i < 4; i++) assert.equal((await form('/login/code', { email: 'gus@example.com', code: wrong })).status, 400);
    assert.deepEqual({ ...await token() }, { used: 0, attempts: 4 });
    assert.equal((await form('/login/code', { email: 'gus@example.com', code: wrong })).status, 400);
    assert.deepEqual({ ...await token() }, { used: 1, attempts: 5 });
    assert.equal((await form('/login/code', { email: 'gus@example.com', code: codeIn(mail) })).status, 400);
    assert.equal((await e.request('POST', '/join/' + linkIn(mail), undefined, { as: null })).status, 410);

    // Tries sent together each claim an attempt before comparing, so they get 5 between them.
    await form('/login', { email: 'gus@example.com' });
    const [next] = await sent(1);
    const others = [...Array(12).keys()].map((i) => String(i).padStart(6, '0')).filter((c) => c !== codeIn(next));
    await Promise.all(others.map((code) => form('/login/code', { email: 'gus@example.com', code })));
    assert.equal((await e.first('SELECT attempts FROM invite_tokens WHERE token = ?', linkIn(next))).attempts, 5);
    assert.equal((await form('/login/code', { email: 'gus@example.com', code: codeIn(next) })).status, 400);
  });

  test('/login: 3 tokens per address until they expire, used or not, and 10 a day', async () => {
    await userWith('Cap Count', 'cap@example.com');
    await sent();
    for (let i = 0; i < 4; i++) await form('/login', { email: 'cap@example.com' });
    assert.equal((await sent(3)).length, 3);
    await sentNothing();
    // Used up, they still count until they expire.
    await e.run('UPDATE invite_tokens SET used = 1 WHERE email = ?', 'cap@example.com');
    await form('/login', { email: 'cap@example.com' });
    await sentNothing();
    // Expired ones don't, but a day's still do: 10 in all.
    await e.run('UPDATE invite_tokens SET expires_at = unixepoch() - 60 WHERE email = ?', 'cap@example.com');
    for (let i = 0; i < 3; i++) await form('/login', { email: 'cap@example.com' });
    assert.equal((await sent(3)).length, 3);
    await e.run('UPDATE invite_tokens SET expires_at = unixepoch() - 60 WHERE email = ?', 'cap@example.com');
    for (let i = 0; i < 3; i++) await form('/login', { email: 'cap@example.com' });
    assert.equal((await sent(3)).length, 3);
    await e.run('UPDATE invite_tokens SET expires_at = unixepoch() - 60 WHERE email = ?', 'cap@example.com');
    for (let i = 0; i < 2; i++) await form('/login', { email: 'cap@example.com' });
    assert.equal((await sent(1)).length, 1);
    await sentNothing();
    // A day on, the oldest go and it sends again.
    await e.run('UPDATE invite_tokens SET expires_at = unixepoch() - 86400 WHERE email = ?', 'cap@example.com');
    await form('/login', { email: 'cap@example.com' });
    assert.equal((await sent(1)).length, 1);
  });

  test('/login: a link opened in its own user’s signed-in browser goes home and stays unused', async () => {
    const id = await userWith('Sam Same', 'sam@example.com');
    const cookie = 'session=sam-session';
    await e.run('INSERT INTO sessions (user_id, token, token_hashed, device_name) VALUES (?, ?, 0, ?)', id, 'sam-session', 'Test');
    await sent();
    await form('/login', { email: 'sam@example.com' });
    const [mail] = await sent(1);
    const opened = await e.request('POST', '/join/' + linkIn(mail), undefined, { as: null, headers: { cookie } });
    assert.equal(opened.status, 302);
    assert.equal(opened.headers.get('set-cookie'), null);
    assert.equal((await e.first('SELECT used FROM invite_tokens WHERE token = ?', linkIn(mail))).used, 0);
  });

  test('/login: a return to the app’s connect page or a flight comes back there', async () => {
    await userWith('Ada App', 'ada-app@example.com');
    await sent();
    const back = '/app/connect?challenge=' + 'a'.repeat(43) + '&state=' + 'b'.repeat(22);
    assert.match((await e.request('GET', '/login?return=' + encodeURIComponent(back), undefined, { as: null })).body,
      new RegExp('value="' + back.replaceAll('?', '\\?').replaceAll('&', '&amp;') + '"'));
    await form('/login', { email: 'ada-app@example.com', return: back });
    const [mail] = await sent(1);
    const res = await form('/login/code', { email: 'ada-app@example.com', code: codeIn(mail), return: back });
    assert.equal(res.headers.get('location'), back);
    const flight = '/flights/3/1764000000';
    await form('/login', { email: 'ada-app@example.com', return: flight });
    const [flightMail] = await sent(1);
    assert.equal((await form('/login/code', { email: 'ada-app@example.com', code: codeIn(flightMail), return: flight }))
      .headers.get('location'), flight);
    // Anywhere else goes home.
    await form('/login', { email: 'ada-app@example.com', return: 'https://evil.example/' });
    const [again] = await sent(1);
    assert.equal((await form('/login/code', { email: 'ada-app@example.com', code: codeIn(again), return: 'https://evil.example/' }))
      .headers.get('location'), '/');
  });

  test('an admin adds a user’s addresses: pending until opened; several per user; one user per address', async () => {
    const id = await userWith('Max Multi');
    const other = await userWith('Oli Other', 'oli@example.com');
    await sent();
    const added = await users.addUserEmail(admin, id, { email: 'Max@Example.com' });
    assert.deepEqual(added.pending_email.email, 'max@example.com');
    const [mail] = await sent();
    assert.equal(mail.to, 'max@example.com');
    const listed = () => users.getUsers(admin).then(r => r.users.find(u => u.id === id));
    assert.deepEqual((await listed()).emails, []);
    assert.deepEqual((await listed()).pending_emails.map(p => p.email), ['max@example.com']);

    // Opening it confirms the address and signs in the browser that opened it.
    assert.match((await e.request('GET', '/join/' + linkIn(mail), undefined, { as: null })).body, /Confirm <strong>max@example.com<\/strong>/);
    const opened = await e.request('POST', '/join/' + linkIn(mail), undefined, { as: null });
    assert.equal((await me.getMe(clientAs(sessionOf(opened)))).id, id);
    assert.deepEqual((await listed()).emails.map(x => x.email), ['max@example.com']);
    assert.deepEqual((await listed()).pending_emails, []);

    // A second address on the same account; both sign in.
    await users.addUserEmail(admin, id, { email: 'max.work@example.com' });
    const [second] = await sent();
    await e.request('POST', '/join/' + linkIn(second), undefined, { as: null });
    assert.deepEqual((await listed()).emails.map(x => x.email), ['max@example.com', 'max.work@example.com']);

    // No address on two accounts: refused while another user holds it, and by the table itself.
    await assert.rejects(users.addUserEmail(admin, other, { email: 'max@example.com' }), refused(409, 'That address is on another account'));
    await assert.rejects(users.addUserEmail(admin, id, { email: 'max@example.com' }), refused(409, 'That address is already on this account'));
    await assert.rejects(e.run('INSERT INTO user_emails (user_id, email) VALUES (?, ?)', other, 'max.work@example.com'), /UNIQUE/);

    // Removed, it no longer signs in, and a code already sent to it stops working.
    await form('/login', { email: 'max.work@example.com' });
    const [code] = await sent(1);
    const work = (await listed()).emails.find(x => x.email === 'max.work@example.com');
    assert.deepEqual(await users.removeUserEmail(admin, id, work.id), { ok: true });
    assert.equal((await form('/login/code', { email: 'max.work@example.com', code: codeIn(code) })).status, 400);
    await form('/login', { email: 'max.work@example.com' });
    await sentNothing();
    await assert.rejects(users.removeUserEmail(admin, other, work.id), refused(404, 'Email not found'));
  });

  test('two users sent links to one address: the first opened gets it; the other still signs in', async () => {
    const a = await userWith('Ann First');
    const b = await userWith('Bea Second');
    await sent();
    await users.addUserEmail(admin, a, { email: 'shared@example.com' });
    await users.addUserEmail(admin, b, { email: 'shared@example.com' });
    const [toA, toB] = await sent();
    await e.request('POST', '/join/' + linkIn(toA), undefined, { as: null });
    const opened = await e.request('POST', '/join/' + linkIn(toB), undefined, { as: null });
    assert.equal((await me.getMe(clientAs(sessionOf(opened)))).id, b);
    assert.deepEqual(await e.all('SELECT user_id FROM user_emails WHERE email = ?', 'shared@example.com'), [{ user_id: a }]);
  });

  test('a link to an address another user got first, opened signed in, says so', async () => {
    const a = await userWith('Tia Taken', 'taken@example.com');
    const b = await userWith('Uma Unlucky');
    await e.run("INSERT INTO sessions (user_id, token, token_hashed, device_name) VALUES (?, 'uma-session', 0, 'Test')", b);
    await e.run("INSERT INTO invite_tokens (token, type, user_id, expires_at, email) VALUES (?, 'device_link', ?, unixepoch() + 600, ?)",
      'f'.repeat(64), b, 'taken@example.com');
    const opened = await e.request('POST', '/join/' + 'f'.repeat(64), undefined, { as: null, headers: { cookie: 'session=uma-session' } });
    assert.equal(opened.status, 409);
    assert.match(opened.body, /taken@example\.com is already on another account here/);
    assert.deepEqual(await e.all('SELECT user_id FROM user_emails WHERE email = ?', 'taken@example.com'), [{ user_id: a }]);
  });

  test('on the hour, the cron deletes join tokens a day past their expiry', async () => {
    const at = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
    const now = at.getTime() / 1000;
    await e.run("INSERT INTO invite_tokens (token, type, invited_name, invited_role, expires_at) VALUES ('old-invite', 'invite', 'Old', 'viewer', ?)", now - 86400 - 1);
    await e.run("INSERT INTO invite_tokens (token, type, invited_name, invited_role, expires_at) VALUES ('recent-invite', 'invite', 'Recent', 'viewer', ?)", now - 3600);
    await e.scheduled({ scheduledTime: at });
    const left = (await e.all("SELECT token FROM invite_tokens WHERE token IN ('old-invite', 'recent-invite')")).map(r => r.token);
    assert.deepEqual(left, ['recent-invite']);
  });

  test('a user’s own addresses; opened in their own signed-in browser, the link only confirms', async () => {
    await sent();
    assert.deepEqual(await me.getMyEmails(admin), { emails: [], pending_emails: [] });
    const added = await me.addMyEmail(admin, { email: 'ada@example.com' });
    assert.equal(added.pending_email.email, 'ada@example.com');
    assert.deepEqual((await me.getMyEmails(admin)).pending_emails.map(p => p.email), ['ada@example.com']);
    const [mail] = await sent();
    const sessions = (await e.all('SELECT id FROM sessions WHERE user_id = 1')).length;
    const cookie = 'session=test-admin-session';
    assert.match((await e.request('GET', '/join/' + linkIn(mail), undefined, { as: null, headers: { cookie } })).body, /Add <strong>ada@example.com<\/strong> to your account\?/);
    const opened = await e.request('POST', '/join/' + linkIn(mail), undefined, { as: null, headers: { cookie } });
    assert.equal(opened.status, 302);
    assert.equal(opened.headers.get('set-cookie'), null);
    assert.equal((await e.all('SELECT id FROM sessions WHERE user_id = 1')).length, sessions);
    const { emails } = await me.getMyEmails(admin);
    assert.deepEqual(emails.map(x => x.email), ['ada@example.com']);
    assert.deepEqual(await me.removeMyEmail(admin, emails[0].id), { ok: true });
    await assert.rejects(me.addMyEmail(admin, { email: 'not an address' }), refused(400, 'Enter an email address'));
    // Resent, each is another link, up to 10 unopened.
    for (let i = 0; i < 10; i++) await me.addMyEmail(admin, { email: 'again@example.com' });
    assert.equal((await sent()).length, 10);
    await assert.rejects(me.addMyEmail(admin, { email: 'again@example.com' }),
      refused(429, 'Too many confirmation emails are waiting to be opened. Open one, or try again in a few days.'));
    await e.run('DELETE FROM invite_tokens WHERE email = ?', 'again@example.com');
    // A bounced send leaves nothing pending.
    await assert.rejects(me.addMyEmail(admin, { email: 'ada@bounce.test' }), refused(502, 'The email couldn’t be sent. Try again later.'));
    assert.deepEqual((await me.getMyEmails(admin)).pending_emails, []);
  });

  test('an emailed invite: sent, listed with its address, and redeemed into an account with it', async () => {
    await sent();
    const created = await users.createInvite(admin, { name: 'Ivy Invited', role: 'viewer', email: 'ivy@example.com' });
    assert.equal(created.emailed, true);
    const [mail] = await sent();
    assert.equal(linkIn(mail), created.token);
    assert.match(mail.subject, /Ada Admin invited you/);
    assert.match(mail.text, /for 7 days/);
    assert.equal((await users.getInvites(admin)).invites.find(i => i.token === created.token).email, 'ivy@example.com');
    const opened = await e.request('POST', '/join/' + created.token, undefined, { as: null });
    const ivy = await me.getMe(clientAs(sessionOf(opened)));
    assert.deepEqual((await me.getMyEmails(clientAs(sessionOf(opened)))).emails.map(x => x.email), ['ivy@example.com']);
    assert.equal(ivy.name, 'Ivy Invited');

    // Without an email, as before; a held address or a bounce is refused and leaves no invite.
    assert.equal((await users.createInvite(admin, { name: 'No Mail', role: 'viewer', email: ' ' })).emailed, false);
    await assert.rejects(users.createInvite(admin, { name: 'Dup', role: 'viewer', email: 'ivy@example.com' }), refused(409, 'That address is on another account'));
    await assert.rejects(users.createInvite(admin, { name: 'Bounce', role: 'viewer', email: 'x@bounce.test' }),
      refused(502, 'The email couldn’t be sent. Try again later, or leave the email blank and share the link.'));
    assert.ok(!(await users.getInvites(admin)).invites.some(i => i.invited_name === 'Bounce'));
  });

  test('without an EMAIL binding: no email form, and the email routes refuse', async () => {
    assert.doesNotMatch((await w.request('GET', '/login', undefined, { as: null })).body, /action="\/login"/);
    assert.equal((await w.request('POST', '/api/me/emails', { email: 'a@example.com' })).status, 400);
    assert.equal((await w.request('POST', '/api/invites', { name: 'N', role: 'viewer', email: 'a@example.com' })).status, 400);
  });
});

// Passive matching, iteration 1 (docs/mobile-app-plan.md, Decision 5): the beacon settings,
// an aircraft's minor, the phone's upload and the admin export.
describe('presence (migrations 0013, 0014)', async () => {
  const { createApiClient } = await importCore('api/client');
  const api = await importCore('api/presence');
  const { updateAircraft, getAircraft } = await importCore('api/aircraft');
  let client;
  before(() => { client = createApiClient({ baseUrl: 'http://localhost', fetch: () => w.adminFetch }); });

  test('the beacon settings: a UUID (stored lower-case) and a 16-bit major, or empty to clear', async () => {
    const bad = [{ beacon_uuid: 'nope' }, { beacon_major: 65536 }, { beacon_major: 1.5 }, { beacon_major: -1 }];
    for (const body of bad) assert.equal((await w.request('PATCH', '/api/settings', body)).status, 400, JSON.stringify(body));
    assert.equal((await w.request('PATCH', '/api/settings', { beacon_uuid: '', beacon_major: '' })).status, 200);
    assert.deepEqual(await api.getPresenceConfig(client), { uuid: null, major: null, beacons: [] });
    assert.equal((await w.request('PATCH', '/api/settings', { beacon_uuid: 'E60148F5-4500-475D-A19A-8E46A25506F3', beacon_major: 1 })).status, 200);
    assert.equal((await w.request('PATCH', '/api/settings', { beacon_major: 1 }, { as: 'viewer' })).status, 403);
  });

  test("an aircraft's minor: set, refused when another aircraft has it, cleared", async () => {
    assert.deepEqual(await updateAircraft(client, 'N1', { beacon_minor: 1 }), { ok: true });
    const taken = await w.request('PUT', '/api/aircraft/N2', { beacon_minor: 1 });
    assert.equal(taken.status, 409);
    assert.equal((await w.request('PUT', '/api/aircraft/N2', { beacon_minor: 70000 })).status, 400);
    assert.deepEqual(await updateAircraft(client, 'N2', { beacon_minor: 2 }), { ok: true });
    assert.deepEqual(await updateAircraft(client, 'N2', { beacon_minor: 2 }), { ok: true });
    assert.equal((await getAircraft(client)).aircraft.find(a => a.tail_number === 'N1').beacon_minor, 1);
    // The route's 409 for a minor taken between its check and its write matches on this error.
    await assert.rejects(w.db.prepare("UPDATE aircraft SET beacon_minor = 1 WHERE tail_number = 'N2'").run(), /aircraft\.beacon_minor/);
    // Viewers read the config through their own session.
    const cfg = (await w.request('GET', '/api/presence/config', undefined, { as: 'viewer' })).body;
    assertShape(api.PresenceConfigResponse, cfg);
    assert.deepEqual(cfg, {
      uuid: 'e60148f5-4500-475d-a19a-8e46a25506f3', major: 1,
      beacons: [{ minor: 1, tail_number: 'N1', name: null }, { minor: 2, tail_number: 'N2', name: 'Cub' }],
    });
  });

  test('an upload is stored once, minor → tail at insert, with its as_of; the export returns it', async () => {
    const t0 = next();
    const body = {
      as_of: t0 + 120,
      events: [
        { id: 'a1', kind: 'launch', t: t0, battery: 0.8, detail: { reason: 'location' }, extra: 'stripped' },
        { id: 'a2', kind: 'beacon_enter', t: t0 + 10, minor: 1, rssi: -71 },
        { id: 'a3', kind: 'location', t: t0 + 20, lat: 61.2, lon: -149.9, accuracy_m: 35, detail: { speed: 3.1 } },
        { id: 'a4', kind: 'beacon_enter', t: t0 + 30, minor: 9 },
      ],
    };
    const res = await api.uploadPresenceEvents(client, body);
    assert.deepEqual(res, { ok: true, stored: 4 });
    // A retry stores nothing new.
    assert.equal((await w.request('POST', '/api/presence/events', body)).body.stored, 0);
    // Moving the beacon later doesn't change what was stored.
    await updateAircraft(client, 'N1', { beacon_minor: null });
    const out = await api.exportPresenceEvents(client, t0, t0 + 1000);
    assert.deepEqual(out.events.map(e => [e.client_event_id, e.kind, e.aircraft_tail]), [
      ['a1', 'launch', null], ['a2', 'beacon_enter', 'N1'], ['a3', 'location', null], ['a4', 'beacon_enter', null], [out.events[4].client_event_id, 'as_of', null],
    ]);
    assert.equal(out.events.filter(e => e.kind === 'as_of').length, 1);
    assert.deepEqual(out.events[0].detail, { reason: 'location' });
    assert.equal(out.events[0].user_name, 'Ada Admin');
    assert.equal(out.events[3].minor, 9);
    await updateAircraft(client, 'N1', { beacon_minor: 1 });
  });

  test('a full batch is one write; a bigger one is refused; a long detail is a marker; as_of is optional and never in the future', async () => {
    const t0 = next();
    const events = Array.from({ length: api.MAX_PRESENCE_BATCH }, (_, i) => ({ id: `full${i}`, kind: 'location', t: t0, lat: 61, lon: -150 }));
    events[0] = { id: 'full0', kind: 'launch', t: t0, detail: { blob: 'x'.repeat(3000) } };
    assert.deepEqual(await api.uploadPresenceEvents(client, { events }), { ok: true, stored: api.MAX_PRESENCE_BATCH });
    const tooMany = [...events, { id: 'one-more', kind: 'location', t: t0 }];
    assert.equal((await w.request('POST', '/api/presence/events', { events: tooMany })).status, 400);
    const first = await api.exportPresenceEvents(client, t0, t0 + 1);
    assert.equal(first.events.filter(e => e.kind === 'as_of').length, 0);
    const long = JSON.stringify(events[0].detail);
    assert.deepEqual(first.events.find(e => e.client_event_id === 'full0').detail, { truncated: true, length: long.length, head: long.slice(0, 400) });
    const future = Math.floor(Date.now() / 1000) + 86400 * 365;
    await api.uploadPresenceEvents(client, { as_of: future, events: [] });
    const asOf = (await api.exportPresenceEvents(client, 0, future + 1)).events.filter(e => e.kind === 'as_of');
    assert.ok(asOf.length > 0);
    assert.ok(asOf.every(e => e.t <= Math.floor(Date.now() / 1000)), 'as_of clamped to now');
  });

  test('the export pages by (t, id) with a cursor', async () => {
    const t0 = next();
    const total = api.PRESENCE_EXPORT_PAGE + 3;
    for (let i = 0; i < total; i += api.MAX_PRESENCE_BATCH) {
      const n = Math.min(api.MAX_PRESENCE_BATCH, total - i);
      await api.uploadPresenceEvents(client, { events: Array.from({ length: n }, (_, k) => ({ id: `page${i + k}`, kind: 'location', t: t0 + ((i + k) % 7) })) });
    }
    const first = await api.exportPresenceEvents(client, t0, t0 + 7);
    assert.equal(first.events.length, api.PRESENCE_EXPORT_PAGE);
    assert.ok(first.next);
    const second = await api.exportPresenceEvents(client, t0, t0 + 7, first.next);
    assert.equal(second.events.length, 3);
    assert.equal(second.next, null);
    const ids = [...first.events, ...second.events].map(e => e.client_event_id);
    assert.equal(new Set(ids).size, total);
    const keys = [...first.events, ...second.events].map(e => [e.t, e.id]);
    assert.ok(keys.every((k, i) => i === 0 || k[0] > keys[i - 1][0] || (k[0] === keys[i - 1][0] && k[1] > keys[i - 1][1])));
    assert.equal((await w.request('GET', `/api/presence/events?after=nope`)).status, 400);
    // A cursor before the range starts at from; one past it, and a range that ends before it
    // starts, return nothing.
    assert.equal((await api.exportPresenceEvents(client, t0 + 6, t0 + 7, `${t0 - 100}:1`)).events.length, Math.floor(total / 7));
    assert.deepEqual((await api.exportPresenceEvents(client, t0, t0 + 7, `${t0 + 100}:1`)).events, []);
    assert.deepEqual((await api.exportPresenceEvents(client, t0 + 7, t0)).events, []);
    assert.equal((await w.request('GET', `/api/presence/events?after=${encodeURIComponent(first.next)}`, undefined, { as: 'viewer' })).status, 403);
  });

  test("a user's uploads are capped per day; the phone keeps its queue", async () => {
    // The viewer has the day's worth already (seeded), so one more event is refused.
    const { MAX_PRESENCE_EVENTS_PER_DAY } = await importCore('api/presence-requests');
    await w.db.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO presence_events (user_id, client_event_id, kind, t) SELECT 2, 'cap' || i, 'location', 1 FROM n`
    ).bind(MAX_PRESENCE_EVENTS_PER_DAY).run();
    const one = { events: [{ id: 'over', kind: 'location', t: 1 }] };
    assert.equal((await w.request('POST', '/api/presence/events', one, { as: 'viewer' })).status, 403);
    assert.equal((await w.request('POST', '/api/presence/events', { as_of: 1, events: [] }, { as: 'viewer' })).status, 200);
    // A day later they no longer count.
    await w.db.prepare("UPDATE presence_events SET received_at = received_at - 86401 WHERE user_id = 2 AND client_event_id LIKE 'cap%'").run();
    assert.equal((await w.request('POST', '/api/presence/events', one, { as: 'viewer' })).body.stored, 1);
    await w.db.prepare("DELETE FROM presence_events WHERE user_id = 2 AND (client_event_id LIKE 'cap%' OR client_event_id = 'over')").run();
  });

  test('refuses a bad batch, a viewer export and a bad range', async () => {
    assert.equal((await w.request('POST', '/api/presence/events', { as_of: 1, events: [{ id: 'x', kind: 'teleport', t: 1 }] })).status, 400);
    assert.equal((await w.request('POST', '/api/presence/events', { as_of: 1, events: [{ id: 'x', kind: 'location', t: 1, lat: 91 }] })).status, 400);
    for (const t of [-1, 1e300]) {
      assert.equal((await w.request('POST', '/api/presence/events', { events: [{ id: 'x', kind: 'location', t }] })).status, 400, `t ${t}`);
      assert.equal((await w.request('POST', '/api/presence/events', { as_of: t, events: [] })).status, 400, `as_of ${t}`);
    }
    assert.equal((await w.request('POST', '/api/presence/events', { as_of: 1, events: [] }, { as: 'viewer' })).status, 200);
    assert.equal((await w.request('GET', '/api/presence/events', undefined, { as: 'viewer' })).status, 403);
    assert.equal((await w.request('GET', '/api/presence/events?from=abc')).status, 400);
    assertShape(api.PresenceExportResponse, (await w.request('GET', '/api/presence/events')).body);
  });
});
