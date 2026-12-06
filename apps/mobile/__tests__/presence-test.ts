import { describePresenceEvent, presenceConfig, presenceConfigChanged, presenceEventTime } from '@/lib/presence-log';

const server = {
  uuid: 'e60148f5-4500-475d-a19a-8e46a25506f3', major: 1,
  beacons: [{ minor: 1, tail_number: 'N1', name: null }, { minor: 2, tail_number: 'N2', name: 'Cub' }],
};

test("the module's configuration from the server's; no beacons until the UUID and major are set", () => {
  const c = presenceConfig('acct', 'h.example', server);
  expect(c).toEqual({ accountId: 'acct', host: 'h.example', uuid: server.uuid, major: 1, beacons: [{ minor: 1, tail: 'N1' }, { minor: 2, tail: 'N2' }] });
  expect(presenceConfig('acct', 'h.example', { ...server, uuid: null }).beacons).toEqual([]);
  expect(presenceConfigChanged({ supported: true, ...c }, c)).toBe(false);
  expect(presenceConfigChanged({ supported: true, ...c, beacons: c.beacons.slice(1) }, c)).toBe(true);
  expect(presenceConfigChanged({ supported: true, ...c, major: 2 }, c)).toBe(true);
  expect(presenceConfigChanged({ supported: true, ...c, accountId: 'other' }, c)).toBe(true);
});

test("the log's lines: the aircraft by its minor, then what was measured", () => {
  const tails = new Map([[1, 'N1']]);
  expect(describePresenceEvent({ id: 'a', kind: 'beacon_enter', t: 100, minor: 1, battery: 0.8, detail: { delivered: 130, app_state: 'background' } }, tails))
    .toEqual({ title: 'Beacon in range · N1', detail: 'delivered after 30 s · in background · battery 80%' });
  expect(describePresenceEvent({ id: 'b', kind: 'beacon_range', t: 100, minor: 9, rssi: -71 }, tails))
    .toEqual({ title: 'Signal · minor 9', detail: '-71 dBm' });
  expect(describePresenceEvent({ id: 'c', kind: 'beacon_range', t: 100, detail: { samples: 0 } }, tails).detail).toBe('no beacons heard');
  expect(describePresenceEvent({ id: 'd', kind: 'location', t: 100, lat: 61.2, lon: -149.9, accuracy_m: 35.4, detail: { speed: 10 } }, tails).detail)
    .toBe('61.20000, -149.90000 · ±35 m · 22 mph');
  expect(describePresenceEvent({ id: 'e', kind: 'launch', t: 100, detail: { reason: 'location' } }, tails))
    .toEqual({ title: 'Launch', detail: 'location' });
});

test("an event's time has its date only when it isn't today", () => {
  // Noon local time, so a minute earlier is the same day in any timezone.
  const now = new Date(2026, 11, 4, 12).getTime() / 1000;
  expect(presenceEventTime(now - 60, now)).not.toMatch(/Dec/);
  expect(presenceEventTime(now - 3 * 86400, now)).toMatch(/Dec/);
});
