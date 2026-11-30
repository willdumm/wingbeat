// @wingbeat/core/settings, imported directly: the tracker history import's month windows
// and default start in operator days; the warning Settings > General shows before a
// timezone change moves the duty log's records; and the Account page's device and email
// rows and request bodies; and the Pilots page's rows and name. The modal and its requests
// stay on the page (checked through the shipped bundle at the end).

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore, plain, TZ } from './core.mjs';
import { loadEngine } from './harness.mjs';

const settings = await importCore('settings');
const { tzLocalToEpoch } = await importCore('time');
const at = (date, hhmm = '12:00') => tzLocalToEpoch(TZ, date, hhmm);

describe('importWindows', () => {
  test('from a mid-month date: to the first of the next month, then a month at a time, the last open', () => {
    assert.deepEqual(settings.importWindows(TZ, at('2026-11-03'), '2026-08-15'), [
      { d1: '2026-08-15', d2: '2026-09-01', label: 'Aug 2026' },
      { d1: '2026-09-01', d2: '2026-10-01', label: 'Sep 2026' },
      { d1: '2026-10-01', d2: '2026-11-01', label: 'Oct 2026' },
      { d1: '2026-11-01', d2: null, label: 'Nov 2026' },
    ]);
  });

  test('across a year; on the first of a month the window before it closes on today', () => {
    assert.deepEqual(settings.importWindows(TZ, at('2027-01-01'), '2026-12-20'), [
      { d1: '2026-12-20', d2: '2027-01-01', label: 'Dec 2026' },
      { d1: '2027-01-01', d2: null, label: 'Jan 2027' },
    ]);
  });

  test('today is the operator’s: the evening of Oct 31 in Anchorage is Nov 1 in UTC', () => {
    const evening = at('2026-10-31', '20:00');
    assert.deepEqual(settings.importWindows(TZ, evening, '2026-10-15').map(w => w.d1), ['2026-10-15']);
    assert.deepEqual(settings.importWindows('UTC', evening, '2026-10-15').map(w => w.d1), ['2026-10-15', '2026-11-01']);
  });

  test('from today: one open window; from after today: none', () => {
    assert.deepEqual(settings.importWindows(TZ, at('2026-11-03'), '2026-11-03'), [{ d1: '2026-11-03', d2: null, label: 'Nov 2026' }]);
    assert.deepEqual(settings.importWindows(TZ, at('2026-11-03'), '2026-11-04'), []);
  });
});

test('importDefaultFrom: a year before the operator’s today, Feb 29 to Mar 1', () => {
  assert.equal(settings.importDefaultFrom(TZ, at('2026-11-03')), '2025-11-03');
  assert.equal(settings.importDefaultFrom(TZ, at('2028-02-29')), '2027-03-01');
  // 20:00 on Dec 31 in Anchorage is already Jan 1 in UTC.
  assert.equal(settings.importDefaultFrom(TZ, at('2026-12-31', '20:00')), '2025-12-31');
});

describe('timezoneChangeWarning', () => {
  test('names what the duty log holds, the old and new zone, and what changes', () => {
    const ask = settings.timezoneChangeWarning('America/Anchorage', 'Europe/Berlin', { duty_days: 1204, default_duties: 1 });
    assert.equal(ask, 'The duty log has 1,204 duty days and 1 default duty entry, stored as dates and times in America/Anchorage. ' +
      'After the change they’re read in Europe/Berlin: a duty start of 08:00 stays 08:00, now in Europe/Berlin, and flights near ' +
      'midnight can move to a different day, which changes that day’s flight time and rest. Change the timezone to Europe/Berlin anyway?');
    assert.match(settings.timezoneChangeWarning('UTC', 'Asia/Tokyo', { duty_days: 0, default_duties: 3 }), /^The duty log has 3 default duty entries, /);
  });

  test('nothing to warn about: the same zone, or no duty records', () => {
    assert.equal(settings.timezoneChangeWarning(TZ, TZ, { duty_days: 5, default_duties: 1 }), null);
    assert.equal(settings.timezoneChangeWarning(TZ, 'UTC', { duty_days: 0, default_duties: 0 }), null);
  });
});

describe('the Account page’s devices and email addresses', () => {
  test('a device: its name, or Unnamed device; when it was last seen, in the operator’s timezone', () => {
    assert.equal(settings.deviceLabel({ device_name: 'Sam’s iPhone' }), 'Sam’s iPhone');
    assert.equal(settings.deviceLabel({ device_name: null }), 'Unnamed device');
    assert.equal(settings.deviceDetail(TZ, { last_seen_at: at('2026-11-03', '23:30') }), 'Last seen Nov 3, 2026');
    assert.equal(settings.deviceDetail('UTC', { last_seen_at: at('2026-11-03', '23:30') }), 'Last seen Nov 4, 2026');
  });

  test('renaming sends the name trimmed, and an empty one clears it', () => {
    assert.deepEqual(settings.deviceRenameRequest('  Hangar iPad '), { device_name: 'Hangar iPad' });
    assert.deepEqual(settings.deviceRenameRequest('   '), { device_name: '' });
  });

  test('an address sent a link says when the link expires', () => {
    assert.equal(settings.pendingEmailDetail(TZ, { expires_at: at('2026-11-05') }), 'Verification link sent · Expires Nov 5, 2026');
  });

  test('adding an address sends it trimmed; a blank field sends nothing', () => {
    assert.deepEqual(settings.emailAddRequest(' sam@example.com '), { email: 'sam@example.com' });
    assert.equal(settings.emailAddRequest('  '), null);
  });
});

describe('the Aircraft page', () => {
  test('a row: the tail, then the name when there is one', () => {
    assert.equal(settings.aircraftLabel({ tail_number: 'N123AB', name: 'Cub' }), 'N123AB – Cub');
    assert.equal(settings.aircraftLabel({ tail_number: 'N123AB', name: null }), 'N123AB');
    assert.equal(settings.aircraftLabel({ tail_number: 'N123AB', name: '' }), 'N123AB');
  });

  test('adding one: the tail trimmed and upper-cased, a blank name null; a blank tail sends nothing', () => {
    assert.deepEqual(settings.aircraftAddRequest(' n123ab ', ' Cub '), { tail_number: 'N123AB', name: 'Cub' });
    assert.deepEqual(settings.aircraftAddRequest('N1', '  '), { tail_number: 'N1', name: null });
    assert.equal(settings.aircraftAddRequest('  ', 'Cub'), null);
  });

  test('renaming one: trimmed, a blank name clears it', () => {
    assert.equal(settings.aircraftNameInput(' Super Cub '), 'Super Cub');
    assert.equal(settings.aircraftNameInput(''), null);
  });
});

describe('the Pilots page', () => {
  const pilot = { default_duties: [
    { effective_date: '2026-01-01', duty_start: '08:00', duty_end: '17:00' },
    { effective_date: '2026-11-04', duty_start: null, duty_end: null },
  ] };

  test('a pilot’s row: the default duty in force on the operator’s today, or nothing', () => {
    assert.equal(settings.pilotDetail(TZ, at('2026-11-03', '23:30'), pilot), 'Default duty 08:00–17:00');
    assert.equal(settings.pilotDetail('UTC', at('2026-11-03', '23:30'), pilot), '');
    assert.equal(settings.pilotDetail(TZ, at('2026-11-03'), { default_duties: [] }), '');
  });

  test('adding or renaming a pilot sends the name trimmed; a blank field sends nothing', () => {
    assert.deepEqual(settings.pilotNameRequest('  Sam Lee '), { name: 'Sam Lee' });
    assert.equal(settings.pilotNameRequest('  '), null);
  });
});

test('reads the clock only from now, and the page’s globals bind the operator timezone and the clock', () => {
  const now = at('2026-11-03');
  const realNow = Date.now;
  Date.now = () => { throw new Error('Date.now() read'); };
  let windows, from;
  try {
    windows = settings.importWindows(TZ, now, '2026-09-10');
    from = settings.importDefaultFrom(TZ, now);
  } finally {
    Date.now = realNow;
  }
  const engine = loadEngine({ now: '2026-11-03 12:00' });
  assert.deepEqual(plain(engine.trackerImportWindows('2026-09-10')), windows);
  assert.equal(engine.trackerImportDefaultFrom(), from);
  assert.equal(engine.timezoneChangeWarning(TZ, 'UTC', { duty_days: 2, default_duties: 0 }),
    settings.timezoneChangeWarning(TZ, 'UTC', { duty_days: 2, default_duties: 0 }));
  assert.equal(engine.fmtTzDateTime(now), 'Nov 3, 2026, 12:00 AKST');
  assert.equal(engine.fmtTzDate(now), 'Nov 3, 2026');
  assert.equal(engine.deviceLabel({ device_name: null }), 'Unnamed device');
  assert.equal(engine.deviceDetail({ last_seen_at: now }), 'Last seen Nov 3, 2026');
  assert.deepEqual(plain(engine.deviceRenameRequest(' iPad ')), { device_name: 'iPad' });
  assert.equal(engine.pendingEmailDetail({ expires_at: now }), 'Verification link sent · Expires Nov 3, 2026');
  assert.deepEqual(plain(engine.emailAddRequest(' a@b.c ')), { email: 'a@b.c' });
  assert.equal(engine.pilotDetail({ default_duties: [{ effective_date: '2026-11-03', duty_start: '07:00', duty_end: '15:00' }] }),
    'Default duty 07:00–15:00');
  assert.deepEqual(plain(engine.pilotNameRequest(' Sam ')), { name: 'Sam' });
  assert.equal(engine.aircraftLabel({ tail_number: 'N1', name: 'Cub' }), 'N1 – Cub');
  assert.equal(engine.aircraftNameInput(' '), null);
  assert.deepEqual(plain(engine.aircraftAddRequest(' n1 ', '')), { tail_number: 'N1', name: null });
});
