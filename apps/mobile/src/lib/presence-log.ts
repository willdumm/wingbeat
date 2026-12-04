/**
 * The presence test's pure parts (lib/presence-upload.ts has the upload): the module's configuration
 * from the server's, and its events as the test page's log shows them.
 */
import type { PresenceConfigResponse, PresenceEventKind } from '@wingbeat/core/api/presence';
import type { PresenceConfig, PresenceStatus, RecordedPresenceEvent } from '../../modules/wingbeat-presence';

/** The module's configuration from the server's, for the account it uploads to. */
export function presenceConfig(accountId: string, host: string, server: PresenceConfigResponse): PresenceConfig {
  return {
    accountId,
    host,
    uuid: server.uuid ?? '',
    major: server.major ?? 0,
    beacons: server.uuid && server.major != null ? server.beacons.map((b) => ({ minor: b.minor, tail: b.tail_number })) : [],
  };
}

/** Whether the module's stored configuration differs from `next`. */
export function presenceConfigChanged(status: PresenceStatus, next: PresenceConfig): boolean {
  return status.accountId !== next.accountId || status.uuid !== next.uuid || status.major !== next.major || status.host !== next.host
    || beaconKey(status.beacons ?? []) !== beaconKey(next.beacons);
}

/** The beacons as one string, whatever order the module's dictionaries list their keys in. */
const beaconKey = (beacons: PresenceConfig['beacons']) => beacons.map((b) => `${b.minor}:${b.tail}`).sort().join(',');

const BEACON_STATES: Record<string, string> = { satisfied: 'In range', unsatisfied: 'Out of range', unknown: 'Unknown', unmonitored: 'Not monitored' };

/** A condition's state for the status list. */
export const beaconStateLabel = (state: string) => BEACON_STATES[state] ?? state;

const KIND_TITLES: Record<PresenceEventKind, string> = {
  beacon_enter: 'Beacon in range',
  beacon_exit: 'Beacon out of range',
  beacon_state: 'Beacon state',
  beacon_range: 'Signal',
  location: 'Location',
  location_start: 'Location on',
  location_stop: 'Location off',
  monitoring_on: 'Monitoring on',
  monitoring_off: 'Monitoring off',
  bluetooth: 'Bluetooth',
  launch: 'Launch',
  authorization: 'Permission',
};

/** An event as the log's title (what and which aircraft) and detail line. */
export function describePresenceEvent(e: RecordedPresenceEvent, tails: Map<number, string>): { title: string; detail: string } {
  const d = (e.detail ?? {}) as Record<string, unknown>;
  const aircraft = e.minor != null ? (tails.get(e.minor) ?? `minor ${e.minor}`) : null;
  const title = (KIND_TITLES[e.kind as PresenceEventKind] ?? e.kind) + (aircraft ? ` · ${aircraft}` : '');
  const parts: string[] = [];
  if (e.rssi != null) parts.push(`${e.rssi} dBm`);
  if (e.lat != null && e.lon != null) parts.push(`${e.lat.toFixed(5)}, ${e.lon.toFixed(5)}`);
  if (e.accuracy_m != null) parts.push(`±${Math.round(e.accuracy_m)} m`);
  if (typeof d.speed === 'number' && d.speed >= 0) parts.push(`${Math.round(d.speed * 2.23694)} mph`);
  for (const key of ['reason', 'state', 'status', 'error'] as const) {
    if (typeof d[key] === 'string') parts.push(d[key] as string);
  }
  if (typeof d.samples === 'number' && e.kind === 'beacon_range' && !d.samples) parts.push('no beacons heard');
  if (typeof d.delivered === 'number') {
    const delay = Math.round(d.delivered - e.t);
    if (delay > 1) parts.push(`delivered after ${delay} s`);
  }
  if (d.app_state === 'background') parts.push('in background');
  if (e.battery != null) parts.push(`battery ${Math.round(e.battery * 100)}%`);
  return { title, detail: parts.join(' · ') };
}

/** An event's time for the log: the time of day, with the date when it isn't today. */
export function presenceEventTime(t: number, now = Date.now() / 1000): string {
  const date = new Date(t * 1000);
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return new Date(now * 1000).toDateString() === date.toDateString()
    ? time
    : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}
