// @wingbeat/core/settings/*, Settings' page modules, imported directly as one bundle: the tracker
// history import's month windows and default start in operator days; the warning Settings > General shows before a
// timezone change moves the duty log's records; and the Account page's device and email
// rows and request bodies; the Pilots page's rows and name; and the Trackers page's rows,
// request bodies and questions, and the history import's run and status lines. The modal and its requests
// stay on the page (checked through the shipped bundle at the end). Also the Duty limits page's
// dated list, form, body and questions; and the Notifications page's bodies and target rows; and
// the Get Started checklist; and the Map Content page's basemap and overlay forms.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { importCore, plain, TZ } from './core.mjs';
import { loadEngine } from './harness.mjs';

const settings = await importCore([
  'settings/account',
  'settings/aircraft',
  'settings/duty-limits',
  'settings/general',
  'settings/get-started',
  'settings/map-content',
  'settings/notifications',
  'settings/pilots',
  'settings/tracker-import',
  'settings/trackers',
  'settings/users',
]);
const { aircraftLabel } = await importCore('format');
const duty = await importCore('duty');
const { fmtTzDateTime, tzLocalToEpoch } = await importCore('time');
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

describe('the General page’s beacon fields', () => {
  test('a UUID (lower-cased) and a 16-bit major; blank clears; anything else a message', () => {
    assert.deepEqual(settings.beaconSettingsRequest({ uuid: ' E60148F5-4500-475D-A19A-8E46A25506F3 ', major: ' 01 ' }),
      { beacon_uuid: 'e60148f5-4500-475d-a19a-8e46a25506f3', beacon_major: '1' });
    assert.deepEqual(settings.beaconSettingsRequest({ uuid: '', major: '' }), { beacon_uuid: '', beacon_major: '' });
    assert.equal(typeof settings.beaconSettingsRequest({ uuid: 'e60148f5', major: '' }), 'string');
    assert.equal(typeof settings.beaconSettingsRequest({ uuid: '', major: '65536' }), 'string');
  });
});

describe('the General page’s Save', () => {
  const fields = { name: '  Seahawk Air ', timezone: TZ, lat: '61.2', lng: ' -149.9', zoom: '9' };

  test('the PATCH body: the name trimmed, the coordinates and zoom as numbers', () => {
    assert.equal(settings.generalSettingsProblem(fields), null);
    assert.deepEqual(plain(settings.generalSettingsRequest(fields)), {
      app_name: 'Seahawk Air', timezone: TZ, map_default_lat: 61.2, map_default_lng: -149.9, map_default_zoom: 9,
    });
    // The ends of the server's ranges are allowed.
    assert.ok(settings.generalSettingsRequest({ ...fields, lat: '-90', lng: '180', zoom: '0' }));
  });

  test('nothing to send, and why: a blank or long name, no timezone, a blank, non-numeric or out-of-range number', () => {
    const problem = (change) => {
      assert.equal(settings.generalSettingsRequest({ ...fields, ...change }), null);
      return plain(settings.generalSettingsProblem({ ...fields, ...change }));
    };
    assert.deepEqual(problem({ name: '   ' }), { field: 'name', message: 'Enter a name.' });
    assert.deepEqual(problem({ name: 'x'.repeat(61) }), { field: 'name', message: 'The name can be at most 60 characters.' });
    assert.deepEqual(problem({ timezone: '' }), { field: 'timezone', message: 'Choose a timezone.' });
    assert.deepEqual(problem({ lat: '' }), { field: 'lat', message: 'The latitude must be a number from -90 to 90.' });
    assert.deepEqual(problem({ lng: 'west' }), { field: 'lng', message: 'The longitude must be a number from -180 to 180.' });
    assert.deepEqual(problem({ zoom: '23' }), { field: 'zoom', message: 'The zoom must be a number from 0 to 22.' });
  });

  test('a decimal comma reads as a point', () => {
    assert.equal(settings.generalSettingsRequest({ ...fields, lat: '61,2' }).map_default_lat, 61.2);
  });
});

describe('timezoneChoices', () => {
  test('the list with UTC and the current zone, sorted', () => {
    assert.deepEqual(settings.timezoneChoices(['Europe/Berlin', 'America/Anchorage'], 'US/Alaska'),
      ['America/Anchorage', 'Europe/Berlin', 'US/Alaska', 'UTC']);
    assert.deepEqual(settings.timezoneChoices(['UTC', 'Asia/Tokyo'], 'Asia/Tokyo'), ['Asia/Tokyo', 'UTC']);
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
    assert.equal(aircraftLabel({ tail_number: 'N123AB', name: 'Cub' }), 'N123AB – Cub');
    assert.equal(aircraftLabel({ tail_number: 'N123AB', name: null }), 'N123AB');
    assert.equal(aircraftLabel({ tail_number: 'N123AB', name: '' }), 'N123AB');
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

  test('its beacon minor: blank is none, 0 to 65535, anything else a message', () => {
    assert.deepEqual(settings.beaconMinorInput(' '), { minor: null });
    assert.deepEqual(settings.beaconMinorInput(' 7 '), { minor: 7 });
    assert.deepEqual(settings.beaconMinorInput('0'), { minor: 0 });
    for (const bad of ['65536', '-1', '1.5', 'x']) assert.ok('error' in settings.beaconMinorInput(bad), bad);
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

describe('the Trackers page', () => {
  const pilots = [{ id: 1, name: 'Sam Lee', active: 1 }, { id: 2, name: 'Ada', active: 0 }];
  const tracker = { name: 'Cub inReach', type: 'inreach', assigned_aircraft: null, assigned_pilot: null };

  test('a row: the type, then the aircraft and pilot it has', () => {
    assert.equal(settings.trackerDetail(tracker, pilots), 'inreach');
    assert.equal(settings.trackerDetail({ ...tracker, assigned_aircraft: 'N1', assigned_pilot: 2 }, pilots), 'inreach · N1 · Ada');
    assert.equal(settings.trackerDetail({ ...tracker, assigned_pilot: 9 }, pilots), 'inreach');
  });

  test('the assignment fields offer every aircraft, and the active pilots plus the tracker’s own', () => {
    const aircraft = [{ tail_number: 'N1' }];
    assert.deepEqual(settings.trackerAssignable(aircraft, pilots, null), { aircraft, pilots: [pilots[0]] });
    assert.deepEqual(settings.trackerAssignable(aircraft, pilots, { assigned_pilot: 2 }).pilots, pilots);
  });

  test('a form’s body: trimmed, the typed access code, only the assignment fields it has', () => {
    const fields = { name: ' Cub ', sourceUrl: ' https://share.garmin.com/Feed/Share/x ', accessCode: '' };
    assert.deepEqual(settings.trackerUpdateRequest(fields), { name: 'Cub', source_url: 'https://share.garmin.com/Feed/Share/x' });
    assert.deepEqual(settings.trackerUpdateRequest({ ...fields, accessCode: 'pw', aircraft: null, pilot: 1 }), {
      name: 'Cub', source_url: 'https://share.garmin.com/Feed/Share/x', credentials: { password: 'pw' },
      assigned_aircraft: null, assigned_pilot: 1,
    });
    assert.equal(settings.trackerUpdateRequest({ ...fields, name: ' ' }), null);
    assert.equal(settings.trackerCreateRequest('inreach', { ...fields, sourceUrl: '' }), null);
    assert.equal(settings.trackerCreateRequest(' InReach ', { ...fields, aircraft: 'N1' }).type, 'inreach');
    assert.equal(settings.trackerCreateRequest(' ', fields), null);
  });

  test('adding one with an offered assignment left at none asks first', () => {
    const body = { name: 'Cub', type: 'inreach', source_url: 'https://x', assigned_aircraft: null, assigned_pilot: 1 };
    assert.match(settings.trackerCreateQuestion(body, { aircraft: [{}], pilots: [{}] }), /^No aircraft selected\./);
    assert.match(settings.trackerCreateQuestion({ ...body, assigned_pilot: null }, { aircraft: [{}], pilots: [{}] }), /^No aircraft or pilot selected/);
    assert.equal(settings.trackerCreateQuestion(body, { aircraft: [], pilots: [{}] }), null);
  });

  test('after an edit adds an assignment, it offers it to the tracker’s flights that have none', () => {
    const added = settings.trackerAssignmentsAdded(tracker, { assigned_aircraft: 'N1', assigned_pilot: null });
    assert.deepEqual(added, { aircraft: true, pilot: false });
    assert.deepEqual(settings.trackerAssignmentsAdded({ ...tracker, assigned_aircraft: 'N1' }, { assigned_aircraft: 'N1' }),
      { aircraft: false, pilot: false });
    const saved = { ...tracker, assigned_aircraft: 'N1', assigned_pilot: 1 };
    assert.deepEqual(settings.applyAssignmentOffer(saved, { aircraft: true, pilot: true }, { without_aircraft: 3, without_pilot: 0 }, pilots), {
      message: '3 existing flights from Cub inReach have no aircraft or pilot. Assign them to N1 too?',
      request: { aircraft: true, pilot: false },
    });
    assert.equal(settings.applyAssignmentOffer(saved, { aircraft: true, pilot: true }, { without_aircraft: 1, without_pilot: 1 }, pilots).message,
      '1 existing flight from Cub inReach has no aircraft or pilot. Assign it to N1 / Sam Lee too?');
    assert.equal(settings.applyAssignmentOffer(saved, added, { without_aircraft: 0, without_pilot: 5 }, pilots), null);
    // What the offer is asked with: the body's changes over the tracker's, a left-out field kept and null cleared.
    assert.deepEqual(settings.trackerAfterUpdate({ ...tracker, assigned_pilot: 2 }, { assigned_aircraft: 'N1', assigned_pilot: null }),
      { name: tracker.name, assigned_aircraft: 'N1', assigned_pilot: null });
    assert.deepEqual(settings.trackerAfterUpdate({ ...tracker, assigned_pilot: 2 }, { name: 'Renamed' }),
      { name: 'Renamed', assigned_aircraft: tracker.assigned_aircraft, assigned_pilot: 2 });
  });

  test('tracker types: a name and the feed URL how-to, a type this build doesn’t know as itself', () => {
    assert.equal(settings.trackerTypeName(settings.NEW_TRACKER_TYPE), 'InReach');
    assert.equal(settings.trackerTypeName('spot'), 'spot');
    assert.match(settings.trackerUrlHelp('inreach'), /^1\. Log in to explore\.garmin\.com[^]*\n5\. [^]*\nIf you have a professional account/);
    assert.equal(settings.trackerUrlHelp('spot'), '');
  });

  test('Test Feed: only a typed access code; the answer, a refusal and no answer as its status line', async () => {
    const { ApiHttpError, testFeedError } = await importCore(['settings/trackers', 'api/client']);
    assert.equal(settings.testFeedRequest({ sourceUrl: ' ', accessCode: 'pw' }), null);
    assert.deepEqual(settings.testFeedRequest({ sourceUrl: ' https://x ', accessCode: '' }), { source_url: 'https://x' });
    assert.deepEqual(settings.testFeedRequest({ sourceUrl: 'https://x', accessCode: 'pw' }), { source_url: 'https://x', credentials: { password: 'pw' } });
    assert.equal(settings.testFeedResult(TZ, { ok: true, points: 1234, latest: at('2026-11-03') }),
      'The feed works: 1,234 positions in the last 30 days, latest Nov 3, 2026, 12:00 AKST.');
    assert.equal(settings.testFeedResult(TZ, { ok: true, points: 0, latest: null }), 'The feed works, but it has no positions from the last 30 days.');
    assert.match(settings.testFeedResult(TZ, { ok: false, error: 'HTTP 404' }), /^The feed didn’t work: HTTP 404\. /);
    assert.match(testFeedError(new ApiHttpError('/api/trackers/test-feed', 400, 'source_url: not https')), /^The feed didn’t work: source_url: not https\./);
    assert.equal(testFeedError(new TypeError('fetch failed')), 'Couldn’t reach the server.');
  });
});

describe('the tracker history import', () => {
  const windows = settings.importWindows(TZ, at('2026-11-03'), '2026-09-10');

  /** A run's steps, recording the status lines and calls; geocode answers remaining in turn. */
  function steps({ inserted = [], failAt = null, remaining = [], cancelAfter = Infinity } = {}) {
    const log = { status: [], imported: [], cleared: 0, waits: [], geocodes: 0 };
    return {
      log,
      s: {
        importWindow: async (w) => {
          if (w.d1 === failAt) throw new Error('HTTP 502');
          log.imported.push(w.d1);
          return { inserted: inserted[log.imported.length - 1] ?? 0 };
        },
        clearCache: async () => { log.cleared++; },
        geocode: async () => {
          if (log.geocodes >= remaining.length) throw new Error('offline');
          return { remaining: remaining[log.geocodes++] };
        },
        wait: async (ms) => { log.waits.push(ms); },
        cancelled: () => log.status.length >= cancelAfter,
        status: (text) => log.status.push(text),
      },
    };
  }

  test('the warning names what the tracker lacks, only when the operator has some', () => {
    const t = { assigned_aircraft: null, assigned_pilot: null };
    assert.equal(settings.trackerImportWarning(t, { aircraft: [1], pilots: [1] }),
      'This tracker has no aircraft or pilot assigned, so imported flights will be saved without one. Assign it with Edit first.');
    assert.match(settings.trackerImportWarning(t, { aircraft: [], pilots: [1] }), /^This tracker has no pilot assigned/);
    assert.equal(settings.trackerImportWarning({ assigned_aircraft: 'N1', assigned_pilot: 0 }, { aircraft: [1], pilots: [1] }), null);
    assert.equal(settings.trackerImportWarning(t, { aircraft: [], pilots: [] }), null);
  });

  test('imports each window oldest first, clears the cache, then labels until none are left', async () => {
    const { s, log } = steps({ inserted: [1200, 0, 34], remaining: [30, 18, 0] });
    assert.equal(await settings.runTrackerImport(windows, s), null);
    assert.deepEqual(log.imported, ['2026-09-10', '2026-10-01', '2026-11-01']);
    assert.equal(log.cleared, 1);
    assert.deepEqual(log.status.slice(0, 3), ['Importing Sep 2026… 0 positions so far', 'Importing Oct 2026… 1,200 positions so far', 'Importing Nov 2026… 1,200 positions so far']);
    assert.match(log.status[3], /^1,234 positions imported\. Labeling flight origins and destinations: 30 flights left\. /);
    assert.deepEqual(log.waits, [settings.IMPORT_GEOCODE_PAUSE_MS, settings.IMPORT_GEOCODE_PAUSE_MS]);
    assert.equal(log.status.at(-1), '1,234 positions imported. All flights are labeled.');
  });

  test('a failed window stops the run and answers where to resume, clearing the cache for what it added', async () => {
    const { s, log } = steps({ inserted: [5], failAt: '2026-10-01' });
    assert.equal(await settings.runTrackerImport(windows, s), '2026-10-01');
    assert.equal(log.cleared, 1);
    assert.equal(log.status.at(-1), 'Import stopped at Oct 2026: HTTP 502. 5 positions imported; run it again from that month to continue.');
  });

  test('an import that added nothing keeps the cache', async () => {
    const { s, log } = steps({ remaining: [0] });
    await settings.runTrackerImport(windows, s);
    assert.equal(log.cleared, 0);
  });

  test('labeling stops after three rounds without progress, or when the lookup fails', async () => {
    const { s, log } = steps({ remaining: [5, 5, 3, 3, 3, 3, 1] });
    await settings.runTrackerImport(windows.slice(-1), s);
    assert.equal(log.geocodes, 6);
    assert.equal(log.status.at(-1), '0 positions imported. 3 flights are still unlabeled (the place lookup found nothing nearby or is rate-limited). You can run the import again later to retry.');
    const failed = steps({ remaining: [1] });
    await settings.runTrackerImport(windows.slice(-1), failed.s);
    assert.match(failed.log.status.at(-1), /^0 positions imported\. 1 flight is still unlabeled/);
    const unreachable = steps({ remaining: [] });
    await settings.runTrackerImport(windows.slice(-1), unreachable.s);
    assert.equal(unreachable.log.status.at(-1), '0 positions imported. Couldn’t label the flights. You can run the import again later to retry.');
  });

  test('a cancelled run stops and leaves its status line alone', async () => {
    const { s, log } = steps({ inserted: [3], remaining: [9, 8, 7], cancelAfter: 2 });
    assert.equal(await settings.runTrackerImport(windows, s), null);
    assert.deepEqual(log.imported, ['2026-09-10', '2026-10-01']);
    assert.equal(log.status.length, 2);
    assert.equal(log.geocodes, 0);
    assert.equal(log.cleared, 1, 'what it added is downloaded');

    const failing = steps({ failAt: '2026-10-01', cancelAfter: 2 });
    assert.equal(await settings.runTrackerImport(windows, failing.s), null);
    assert.equal(failing.log.status.length, 2, 'a failure after the close isn’t shown');

    // Closed while the second geocode round is in flight.
    const labeling = steps({ remaining: [9, 8] });
    let closed = false;
    const geocode = labeling.s.geocode;
    labeling.s.cancelled = () => closed;
    labeling.s.geocode = async () => { const r = await geocode(); closed = labeling.log.geocodes === 2; return r; };
    await settings.runTrackerImport(windows, labeling.s);
    assert.equal(labeling.log.status.length, 4, 'nor a geocode answer after it');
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
  assert.equal(engine.trackerDetail({ type: 'inreach', assigned_aircraft: 'N1', assigned_pilot: null }, []), 'inreach · N1');
  assert.equal(engine.testFeedResult({ ok: true, points: 1, latest: now }), 'The feed works: 1 position in the last 30 days, latest Nov 3, 2026, 12:00 AKST.');
  assert.equal(engine.trackerDeleteQuestion({ name: 'Cub' }), 'Delete Cub? Historical data is preserved but the tracker will be hidden.');
  assert.equal(engine.trackerImportWarning({ assigned_aircraft: null, assigned_pilot: 1 }, { aircraft: [1], pilots: [] }),
    settings.trackerImportWarning({ assigned_aircraft: null, assigned_pilot: 1 }, { aircraft: [1], pilots: [] }));
  assert.equal(typeof engine.runTrackerImport, 'function');
});

describe('the Users page', () => {
  const pilots = [{ id: 1, name: 'Sam', active: 1 }, { id: 2, name: 'Lee', active: 1 }, { id: 3, name: 'Old', active: 0 }];
  const user = { id: 5, name: 'Sam S', role: 'viewer', is_env_admin: 0, pilot_id: 1, device_count: 1,
    emails: [{ id: 9, email: 'sam@example.com' }], pending_emails: [{ email: 'new@example.com', expires_at: 0 }] };

  test('a user’s row: role, devices, pilot, addresses; the shared account', () => {
    assert.equal(settings.userDetail(user, pilots), 'Viewer · 1 device · Pilot Sam · sam@example.com · new@example.com (not verified)');
    assert.equal(settings.userDetail({ id: 0, role: 'admin', is_env_admin: 1, device_count: 3 }, pilots), 'Admin · Shared account · 3 devices');
  });

  test('who can be changed and deleted: not the shared account, and not yourself', () => {
    assert.equal(settings.userEditable(user), true);
    assert.equal(settings.userEditable({ is_env_admin: 1 }), false);
    assert.equal(settings.userDeletable(user, 4), true);
    assert.equal(settings.userDeletable(user, 5), false);
    assert.equal(settings.userDeletable({ id: 0, is_env_admin: 1 }, 4), false);
    assert.equal(settings.userDeleteQuestion(user), 'Remove Sam S? All their sessions will be deleted.');
  });

  test('a user’s pilot choices: shown ones no one else is, and their own even if hidden', () => {
    const users = [user, { id: 6, pilot_id: 2 }];
    assert.deepEqual(settings.userPilotChoices({ id: 7, pilot_id: null }, users, pilots).map((p) => p.id), []);
    assert.deepEqual(settings.userPilotChoices({ id: 7, pilot_id: 3 }, users, pilots).map((p) => p.id), [3]);
    assert.deepEqual(settings.userPilotChoices(user, users, pilots).map((p) => p.id), [1]);
    assert.deepEqual(settings.userPilotChoices({ id: 6, pilot_id: 2 }, [{ id: 6, pilot_id: 2 }], pilots).map((p) => p.id), [1, 2]);
  });

  test('an invite’s row and link', () => {
    const invite = { token: 'abc', invited_role: 'admin', email: 'jo@example.com', expires_at: at('2026-11-10') };
    assert.equal(settings.inviteDetail(TZ, invite), 'Admin · Emailed to jo@example.com · Expires Nov 10, 2026');
    assert.equal(settings.inviteDetail(TZ, { ...invite, invited_role: 'viewer', email: null }), 'Viewer · Expires Nov 10, 2026');
    assert.equal(settings.invitePath(invite), '/join/abc');
  });

  test('the invite form’s body: the name trimmed, an email only when the instance sends email', () => {
    assert.equal(settings.inviteRequest({ name: '  ', role: 'viewer', email: '' }, true), null);
    assert.deepEqual(plain(settings.inviteRequest({ name: ' Jo ', role: 'admin', email: ' jo@example.com ' }, true)),
      { name: 'Jo', role: 'admin', email: 'jo@example.com' });
    assert.deepEqual(plain(settings.inviteRequest({ name: 'Jo', role: 'viewer', email: 'jo@example.com' }, false)), { name: 'Jo', role: 'viewer' });
    assert.deepEqual(plain(settings.inviteRequest({ name: 'Jo', role: 'viewer', email: '   ' }, true)), { name: 'Jo', role: 'viewer' });
    assert.equal(settings.inviteLinkTitle({ name: 'Jo', email: 'jo@example.com' }, true), 'Invite emailed to jo@example.com. Its link, to share another way:');
    assert.equal(settings.inviteLinkTitle({ name: 'Jo' }, false), 'Invite link for Jo');
  });
});

describe('Duty limits', () => {
  const methods = [{ effective_date: '2026-03-01', method: 'c' }, { effective_date: '2026-01-01', method: 'b' }];
  const newest = duty.dutyDatedNewestFirst([...methods].reverse());

  test('the list newest first, each entry by when it applies', () => {
    assert.deepEqual(newest.map(e => e.effective_date), ['2026-03-01', '2026-01-01']);
    assert.equal(duty.dutyDatedWhen(newest, newest[0]), 'From Mar 1, 2026');
    assert.equal(duty.dutyDatedWhen(newest, newest[1]), 'Before Mar 1, 2026');
    assert.equal(duty.dutyDatedWhen([newest[1]], newest[1]), 'Every day');
    assert.equal(duty.dutyDatedWhen(newest, { ...newest[1] }), 'Before Mar 1, 2026', 'found by its date, not its identity');
  });

  test('the form: an entry as it is, a new one from today with today’s method', () => {
    assert.deepEqual(plain(settings.dutyMethodFields(TZ, at('2026-11-03'), methods, methods[1])), { method: 'b', from: '2026-01-01' });
    assert.deepEqual(plain(settings.dutyMethodFields(TZ, at('2026-11-03'), methods, null)), { method: 'c', from: '2026-11-03' });
    assert.deepEqual(plain(settings.dutyMethodFields(TZ, at('2026-11-03'), [], null)), { method: 'b', from: '2026-11-03' });
  });

  test('the body: as of the history id, an edit replacing its date; a blank date is refused', () => {
    assert.deepEqual(plain(settings.dutyMethodRequest({ method: 'b', from: '2026-11-03' }, null, 7)),
      { effective_date: '2026-11-03', method: 'b', base_history_id: 7 });
    assert.deepEqual(plain(settings.dutyMethodRequest({ method: 'c', from: '2026-02-01' }, methods[1], 7)),
      { effective_date: '2026-02-01', method: 'c', base_history_id: 7, replaces: '2026-01-01' });
    assert.equal(settings.dutyMethodRequest({ method: 'b', from: '' }, null, 7), 'Enter the date it applies from.');
  });

  test('the questions: another entry on the date, not the one edited; a removal', () => {
    assert.equal(settings.dutyMethodReplaceQuestion(methods, null, '2026-03-01'),
      'There’s already an entry dated Mar 1, 2026 ((c) Regularly assigned duty period). Replace it?');
    assert.equal(settings.dutyMethodReplaceQuestion(methods, methods[0], '2026-03-01'), null);
    assert.equal(settings.dutyMethodReplaceQuestion(methods, null, '2026-04-01'), null);
    assert.equal(settings.dutyMethodRemoveQuestion(newest, newest[1]),
      'Remove the duty method entry “Before Mar 1, 2026: (b) Flight time in any 24 hours”? The days it covered then follow the other entries.');
  });
});

describe('Notifications', () => {
  test('the signal-gap body: whole minutes in the server’s range, a blank stop time not sent', () => {
    assert.deepEqual(plain(settings.gapAlertRequest({ after: ' 5 ', stopAfter: '90' })), { gap_alert_minutes: 5, gap_alert_stop_minutes: 90 });
    assert.deepEqual(plain(settings.gapAlertRequest({ after: '5', stopAfter: ' ' })), { gap_alert_minutes: 5 });
    const saved = { after: '5', stopAfter: '90' };
    assert.equal(settings.gapAlertChanged(saved, { after: ' 5', stopAfter: '' }), false, 'a blank stop time keeps the saved one');
    assert.equal(settings.gapAlertChanged(saved, { after: '5', stopAfter: '60' }), true);
    assert.equal(settings.gapAlertChanged(saved, { after: '6', stopAfter: '90' }), true);
    const afterProblem = 'The alert time must be a whole number of minutes from 1 to 1,000,000.';
    for (const after of ['', '0', '5,5', '5.5', '1,000']) assert.equal(settings.gapAlertRequest({ after, stopAfter: '90' }), afterProblem, after);
    assert.equal(settings.gapAlertRequest({ after: '5', stopAfter: '-1' }), 'The stop time must be a whole number of minutes from 1 to 1,000,000.');
    assert.deepEqual(plain(settings.pushoverTokenRequest(' abc ')), { pushover_api_token: 'abc' });
  });

  const hook = { type: 'webhook', url: 'https://example.com/hook', label: null, events: '["takeoff","gap"]', active: 1, last_triggered_at: null, last_status: null };

  test('a target’s row: its label or target, kind, events and last delivery', () => {
    assert.equal(settings.webhookTitle(hook), 'https://example.com/hook');
    assert.equal(settings.webhookTitle({ ...hook, type: 'pushover', url: '' }), 'Pushover');
    assert.equal(settings.webhookTitle({ ...hook, label: 'Ops' }), 'Ops');
    assert.equal(settings.webhookDetail(TZ, hook), 'Webhook · Takeoff, Signal gap · Never triggered');
    const sent = at('2026-11-03', '09:30');
    assert.equal(settings.webhookDetail(TZ, { ...hook, type: 'pushover', events: '["landing"]', last_triggered_at: sent, last_status: 200 }),
      'Pushover · Landing · Last: HTTP 200 at ' + fmtTzDateTime(TZ, sent));
    assert.equal(settings.webhookDetail(TZ, { ...hook, last_triggered_at: sent }), 'Webhook · Takeoff, Signal gap · Last: failed at ' + fmtTzDateTime(TZ, sent));
  });

  test('the add form’s body: only the type’s own target, trimmed; nothing without events or a target', () => {
    const fields = { type: 'webhook', url: ' https://example.com/hook ', pushoverUserKey: 'key', label: ' ', events: ['landing'] };
    assert.deepEqual(plain(settings.webhookCreateRequest(fields)), { type: 'webhook', url: 'https://example.com/hook', label: null, events: ['landing'] });
    assert.deepEqual(plain(settings.webhookCreateRequest({ ...fields, type: 'pushover', label: 'Jo' })),
      { type: 'pushover', pushover_user_key: 'key', label: 'Jo', events: ['landing'] });
    assert.equal(settings.webhookCreateRequest({ ...fields, events: [] }), null);
    assert.equal(settings.webhookCreateRequest({ ...fields, url: '  ' }), null);
    assert.equal(settings.webhookCreateRequest({ ...fields, type: 'pushover', pushoverUserKey: '' }), null);
  });

  test('pausing, resuming and deleting a target', () => {
    assert.deepEqual(plain(settings.webhookToggleRequest(hook)), { active: false });
    assert.deepEqual(plain(settings.webhookToggleRequest({ active: 0 })), { active: true });
    assert.equal(settings.webhookDeleteQuestion({ ...hook, label: 'Ops' }), 'Delete Ops? It gets no more notifications.');
  });
});

describe('the Get Started checklist', () => {
  const fresh = { app_name: 'Wingbeat', map_default_lat: '30', map_default_lng: '0', map_default_zoom: '2' };
  const setUp = { app_name: 'Seahawk Air', map_default_lat: '47.6', map_default_lng: '-122.3', map_default_zoom: '8' };
  const tracker = { assigned_aircraft: 'N12345', assigned_pilot: 1 };
  const data = { settings: fresh, trackers: [], aircraft: 0, pilots: 0, places: 0, users: 1, invites: 0, webhooks: 0 };
  const states = (steps) => steps.map((s) => s.title + ': ' + s.state);

  test('a new instance: every step left, each page’s add form opened where there’s nothing yet', () => {
    const steps = settings.setupSteps(data, false);
    assert.deepEqual(states(steps), [
      'Organization basics: todo', 'Aircraft and pilots: todo', 'Trackers: todo', 'Regions and named points: optional',
      'Import history: optional', 'Invite people: optional', 'Notifications: optional',
    ]);
    assert.deepEqual(steps.map((s) => s.page + (s.add ? '+add' : '')),
      ['general', 'aircraft+add', 'trackers+add', 'map-content', 'trackers', 'users+add', 'notifications']);
  });

  test('aircraft but no pilots: the step opens the pilots’ add form', () => {
    const step = settings.setupSteps({ ...data, aircraft: 1 }, false)[1];
    assert.equal(step.page, 'pilots');
    assert.equal(step.add, true);
  });

  test('hidden once the required steps are done, or once dismissed; Show brings it back', () => {
    const done = { ...data, settings: setUp, trackers: [tracker], aircraft: 1, pilots: 1 };
    assert.equal(settings.setupSteps(done, false), null);
    assert.deepEqual(states(settings.setupSteps({ ...done, places: 2, users: 2, webhooks: 1 }, true)), [
      'Organization basics: done', 'Aircraft and pilots: done', 'Trackers: done', 'Regions and named points: done',
      'Import history: optional', 'Invite people: done', 'Notifications: done',
    ]);
    const dismissed = { ...data, settings: { ...fresh, setup_dismissed: '1' } };
    assert.equal(settings.setupSteps(dismissed, false), null);
    assert.ok(settings.setupSteps(dismissed, true));
    assert.deepEqual(plain(settings.setupDismissRequest(true)), { setup_dismissed: '1' });
    assert.deepEqual(plain(settings.setupDismissRequest(false)), { setup_dismissed: '0' });
  });

  test('the counts: regions and named points together as places, a list that couldn’t be fetched as none', () => {
    const counts = settings.setupCounts({
      regions: { features: [{}, {}] }, namedPoints: { features: [{}] }, users: { users: [{}] }, invites: null, webhooks: { webhooks: [] },
    });
    assert.deepEqual(plain(counts), { places: 3, users: 1, invites: 0, webhooks: 0 });
  });

  test('trackers: done when each live one has its aircraft and pilot (where there are any); unread settings leave the basics to do', () => {
    const base = { ...data, settings: setUp, aircraft: 1, pilots: 1 };
    const trackersState = (trackers) => settings.setupSteps({ ...base, trackers }, true)[2].state;
    assert.equal(trackersState([tracker, { ...tracker, assigned_pilot: null, deleted: 1 }]), 'done');
    assert.equal(trackersState([{ ...tracker, assigned_pilot: null }]), 'todo');
    assert.equal(trackersState([{ ...tracker, deleted: 1 }]), 'todo');
    assert.equal(settings.setupSteps({ ...base, pilots: 0, trackers: [{ ...tracker, assigned_pilot: null }] }, true)[2].state, 'done');
    assert.equal(settings.setupSteps({ ...data, settings: null }, false)[0].state, 'todo');
    assert.equal(trackersState([tracker, { ...tracker, assigned_pilot: null, deleted: true }]), 'done');
  });

  test('the basics need both a name and a map view of the instance’s own', () => {
    const basics = (s) => settings.setupSteps({ ...data, settings: s }, true)[0].state;
    assert.equal(basics({ ...fresh, app_name: 'Seahawk Air' }), 'todo');
    assert.equal(basics({ ...setUp, app_name: 'Wingbeat' }), 'todo');
    assert.equal(basics({ ...fresh, app_name: 'Seahawk Air', map_default_zoom: '5' }), 'done');
  });

  test('pilots but no aircraft: the aircraft’s add form; each optional step done on its own count', () => {
    const step = settings.setupSteps({ ...data, pilots: 1 }, false)[1];
    assert.deepEqual([step.page, step.add], ['aircraft', true]);
    const state = (change, i) => settings.setupSteps({ ...data, ...change }, true)[i].state;
    assert.equal(state({ places: 1 }, 3), 'done');
    assert.equal(state({ users: 2 }, 5), 'done');
    assert.equal(state({ invites: 1 }, 5), 'done');
    assert.equal(state({ webhooks: 1 }, 6), 'done');
  });
});

describe('Map content: basemaps and overlays', () => {
  const fields = { label: ' Imagery ', url: ' https://t.example.com/{z}/{x}/{y}.png ', attribution: ' ', maxZoom: '' };

  test('a basemap body: trimmed, blank attribution and zoom null, the kind only when adding', () => {
    const body = { label: 'Imagery', url: 'https://t.example.com/{z}/{x}/{y}.png', attribution: null, max_zoom: null };
    assert.deepEqual(settings.basemapRequest('raster', fields, false), body);
    assert.deepEqual(settings.basemapRequest('raster', { ...fields, maxZoom: ' 17 ' }, true), { ...body, max_zoom: 17, kind: 'raster' });
    const vector = { ...fields, url: 'https://example.com/alaska.pmtiles' };
    assert.equal(settings.basemapRequest('vector', vector, true).kind, 'vector');
  });

  test('why a form can’t be saved: a label, a URL that suits the kind, a zoom from 1 to 22', () => {
    assert.equal(settings.basemapRequest('raster', { ...fields, label: ' ' }, true), 'Enter a label.');
    assert.equal(settings.basemapRequest('vector', { ...fields, url: '' }, true), 'Enter the PMTiles URL.');
    assert.match(settings.basemapRequest('raster', { ...fields, url: 'https://t.example.com/tiles.json' }, true), /must include \{z\}/);
    assert.match(settings.basemapRequest('vector', fields, true), /\.pmtiles archive/);
    for (const maxZoom of ['0', '23', '5.5', '3.0', '1e1', 'x']) {
      assert.equal(settings.basemapRequest('raster', { ...fields, maxZoom }, false), 'The max native zoom must be a whole number from 1 to 22.');
    }
    assert.equal(settings.overlayRequest({ ...fields, url: '' }, false, null), 'Enter the tile URL.');
  });

  test('moving a basemap swaps it with its neighbour; past either end, nothing', () => {
    const rows = [{ id: 3 }, { id: 1 }, { id: 2 }];
    assert.deepEqual(settings.basemapMoveRequest(rows, 1, -1), { ids: [1, 3, 2] });
    assert.deepEqual(settings.basemapMoveRequest(rows, 1, 1), { ids: [3, 2, 1] });
    assert.equal(settings.basemapMoveRequest(rows, 0, -1), null);
    assert.equal(settings.basemapMoveRequest(rows, 2, 1), null);
  });

  test('rows, fields and the delete question', () => {
    assert.equal(settings.basemapKindName({ kind: 'vector' }), 'Vector');
    assert.equal(settings.basemapUrlLabel('raster'), 'Tile URL');
    assert.equal(settings.tileUrlHint('vector'), 'PMTiles URL, e.g. https://example.com/alaska.pmtiles');
    assert.deepEqual(settings.tileLayerFields({ label: 'A', url: 'u', attribution: null, max_zoom: 12 }),
      { label: 'A', url: 'u', attribution: '', maxZoom: '12' });
    assert.deepEqual(settings.tileLayerFields(), { label: '', url: '', attribution: '', maxZoom: '' });
    assert.equal(settings.tileLayerDeleteQuestion({ label: 'Imagery' }), 'Delete “Imagery”? This removes it from every viewer’s map.');
    assert.equal(settings.overlayDetail({ default_enabled: 1, default_enabled_by_basemap: null }), 'On by default');
    assert.equal(settings.overlayDetail({ default_enabled: 0, default_enabled_by_basemap: { a: true } }), 'Off by default · 1 basemap override');
    assert.equal(settings.overlayDetail({ default_enabled: 0, default_enabled_by_basemap: { a: true, b: false } }), 'Off by default · 2 basemap overrides');
  });

  test('per-basemap defaults: chosen ones set or dropped, a basemap without a choice kept', () => {
    const existing = { topo: true, hidden: false };
    assert.equal(settings.overlayBasemapChoice(existing, 'topo'), 'on');
    assert.equal(settings.overlayBasemapChoice(existing, 'hidden'), 'off');
    assert.equal(settings.overlayBasemapChoice(null, 'topo'), 'default');
    assert.deepEqual(settings.overlayBasemapDefaults(existing, { topo: 'default', sat: 'off' }), { hidden: false, sat: false });
    assert.equal(settings.overlayBasemapDefaults({ topo: true }, { topo: 'default' }), null);
    assert.equal(settings.overlayBasemapDefaults(null, {}), null);
    assert.deepEqual(settings.overlayRequest(fields, true, { sat: false }), {
      label: 'Imagery', url: 'https://t.example.com/{z}/{x}/{y}.png', attribution: null, max_zoom: null,
      default_enabled: true, default_enabled_by_basemap: { sat: false },
    });
  });

  test('Look up details fills only empty fields, and the URL only when it isn’t a template', () => {
    const typed = { label: 'Mine', url: 'https://t.example.com/MapServer', attribution: '', maxZoom: '' };
    const r = settings.tileLookupResult(typed, { source: 'arcgis', label: 'Theirs', attribution: 'USGS', maxZoom: 16, url: 'https://t.example.com/{z}/{y}/{x}' });
    assert.deepEqual(plain(r.fields), { label: 'Mine', url: 'https://t.example.com/{z}/{y}/{x}', attribution: 'USGS', maxZoom: '16' });
    assert.equal(r.status, 'Filled in tile URL, attribution, max zoom from the server’s ArcGIS service info. Check them before saving.');
    const full = { label: 'A', url: 'https://t.example.com/{z}/{x}/{y}', attribution: 'B', maxZoom: '3' };
    const none = settings.tileLookupResult(full, { source: 'tilejson', label: 'X', url: 'https://other/{z}/{x}/{y}' });
    assert.deepEqual(plain(none.fields), full);
    assert.equal(none.status, 'Found the server’s TileJSON, but every field it covers is already filled in.');
    assert.match(settings.tileLookupResult(full, null).status, /doesn’t publish any details/);
    assert.equal(settings.tileLookupError(new Error('offline')), 'Couldn’t reach the server.');
  });
});

describe('Map content’s named points', () => {
  test('the list: by name, as id, name, radius and where', () => {
    const feature = (id, name, maxKm, coordinates) => ({ type: 'Feature', properties: { id, name, maxKm }, geometry: { type: 'Point', coordinates } });
    const list = settings.namedPointsList({ type: 'FeatureCollection', features: [feature(2, 'Uyak', null, [-153.9, 57.6]), feature(1, 'Larsen Bay', 4, [-153.98, 57.54])] });
    assert.deepEqual(plain(list), [
      { id: 1, name: 'Larsen Bay', maxKm: 4, lat: 57.54, lon: -153.98 },
      { id: 2, name: 'Uyak', maxKm: null, lat: 57.6, lon: -153.9 },
    ]);
    assert.equal(settings.namedPointDetail(list[0]), 'Within 4 km');
    assert.equal(settings.namedPointDetail(list[1]), 'Within 10 km (the default)');
    assert.deepEqual(settings.namedPointFields(list[0]), { name: 'Larsen Bay', radius: '4' });
    assert.deepEqual(settings.namedPointFields(), { name: '', radius: '' });
    assert.equal(settings.namedPointDeleteQuestion(list[1]), 'Delete “Uyak”?');
    assert.equal(settings.namedPointsCount(1), '1 named point');
    assert.equal(settings.namedPointsCount(1200), '1,200 named points');
  });

  test('the form’s bodies: a name, and a radius above 0 or blank for the default', () => {
    assert.deepEqual(settings.namedPointRequest({ name: ' Uyak ', radius: '' }), { name: 'Uyak', max_km: null });
    assert.deepEqual(settings.namedPointRequest({ name: 'Uyak', radius: ' 2.5 ' }), { name: 'Uyak', max_km: 2.5 });
    assert.equal(settings.namedPointRequest({ name: ' ', radius: '' }), 'Enter a name.');
    for (const radius of ['0', '-1', 'abc', '3km', 'Infinity']) {
      assert.equal(settings.namedPointRequest({ name: 'Uyak', radius }), 'The radius must be a number of km above 0, or blank for the default.');
    }
    assert.deepEqual(settings.namedPointCreateRequest({ name: 'Uyak', radius: '3' }, 57.6, -153.9), { name: 'Uyak', max_km: 3, lat: 57.6, lon: -153.9 });
    assert.equal(settings.namedPointCreateRequest({ name: '', radius: '3' }, 57.6, -153.9), 'Enter a name.');
  });
});

describe('General’s Set from map', () => {
  const saved = { lat: 57.79, lng: -152.4, zoom: 9 };

  test('the map starts at the fields’ view, each part from the saved view where its field isn’t a number', () => {
    assert.deepEqual(plain(settings.mapViewPickerStart({ lat: '61.2', lng: '-149.9', zoom: '11' }, saved)), { center: [-149.9, 61.2], zoom: 10 });
    assert.deepEqual(plain(settings.mapViewPickerStart({ lat: '61,2', lng: '-149,9', zoom: '' }, saved)), { center: [-149.9, 61.2], zoom: 8 });
    assert.deepEqual(plain(settings.mapViewPickerStart({ lat: '', lng: '-149.9', zoom: '5' }, saved)), { center: [-152.4, 57.79], zoom: 4 });
  });

  test('the map starts within its zoom limits', () => {
    assert.equal(settings.mapViewPickerStart({ lat: '61.2', lng: '-149.9', zoom: '25' }, saved).zoom, 21);
    assert.equal(settings.mapViewPickerStart({ lat: '61.2', lng: '-149.9', zoom: '-3' }, saved).zoom, -1);
  });

  test('a view fills the fields (5 places, the zoom as stored) and reads out to 4', () => {
    const view = { center: [-149.900312, 61.218056], zoom: 9.46 };
    assert.deepEqual(plain(settings.mapViewFields(view)), { lat: '61.21806', lng: '-149.90031', zoom: '10.5' });
    assert.equal(settings.mapViewReadout(view), '61.2181, -149.9003 · zoom 10.5');
  });

  test('the map zooms as far as the zoom field takes', () => {
    assert.deepEqual(plain(settings.MAP_VIEW_PICKER_ZOOM), [-1, 21]);
  });
});
