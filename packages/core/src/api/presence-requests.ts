/**
 * The presence route group's request schemas (api/presence.ts has the responses and the
 * client calls), which the Worker validates its writes with (src/index.ts). In its own module
 * so the browser bundle, which only needs their types, doesn't ship them.
 *
 * Passive matching, iteration 1 (docs/mobile-app-plan.md, Decision 5): the phone uploads what
 * it observed, and nothing matches on it yet.
 */
import * as z from 'zod/mini';

import { BEACON_ID_MAX, BEACON_UUID_RE, parseBeaconId } from '../presence-ids';

export { BEACON_ID_MAX, BEACON_UUID_RE, parseBeaconId };

/**
 * What the phone records. beacon_enter/exit are CLMonitor's per-aircraft state changes (t is
 * the event's own date, detail.delivered when the app got it), beacon_state a condition's other states
 * (unknown, unmonitored), beacon_range a brief ranging's RSSI per beacon on each wake, location
 * a fix (at most one a minute). The rest are diagnostics: location_start/stop (the live
 * updates, with why), monitoring on/off (the auto-log switch, or conditions re-registered),
 * bluetooth (detail.state), launch (detail.reason: user, or a background relaunch for
 * location), authorization (detail.status).
 */
export const PRESENCE_EVENT_KINDS = [
  'beacon_enter', 'beacon_exit', 'beacon_state', 'beacon_range', 'location', 'location_start', 'location_stop',
  'monitoring_on', 'monitoring_off', 'bluetooth', 'launch', 'authorization',
] as const;
export type PresenceEventKind = (typeof PRESENCE_EVENT_KINDS)[number];

/** The most events one POST /api/presence/events takes; the app sends a long queue in parts. */
export const MAX_PRESENCE_BATCH = 500;

/**
 * The longest client event ID, and the longest detail (as JSON) stored: a longer one is stored
 * as { truncated, length, head } with its first PRESENCE_DETAIL_HEAD characters.
 */
export const MAX_CLIENT_EVENT_ID_LENGTH = 64;
export const MAX_PRESENCE_DETAIL_LENGTH = 1000;
export const PRESENCE_DETAIL_HEAD = 400;

/**
 * The most events the server takes from one user in a day (by when it got them): a phone
 * records a few thousand at most, and an offline queue holds at most 10,000. Past it, an
 * upload is refused (403) and the phone keeps its queue.
 */
export const MAX_PRESENCE_EVENTS_PER_DAY = 20_000;

const optNum = z.nullish(z.number());
/** A time in Unix seconds, from 1970 up to 2096 (a phone clock can be far off). */
const unixTime = z.number().check(z.minimum(0), z.maximum(4e9));

/** One event: id is the phone's own, so a retried batch is stored once. t is Unix seconds. */
export const PresenceEvent = z.object({
  id: z.string().check(z.minLength(1), z.maxLength(MAX_CLIENT_EVENT_ID_LENGTH)),
  kind: z.enum(PRESENCE_EVENT_KINDS),
  t: unixTime,
  minor: z.nullish(z.int().check(z.minimum(0), z.maximum(BEACON_ID_MAX))),
  lat: z.nullish(z.number().check(z.minimum(-90), z.maximum(90))),
  lon: z.nullish(z.number().check(z.minimum(-180), z.maximum(180))),
  accuracy_m: optNum,
  rssi: z.nullish(z.int()),
  /** 0 to 1, or null when the phone didn't know. */
  battery: z.nullish(z.number().check(z.minimum(0), z.maximum(1))),
  detail: z.nullish(z.record(z.string(), z.unknown())),
});

/**
 * POST /api/presence/events: a batch from the phone's queue. as_of (Unix seconds), only on the
 * batch that empties the queue, is when the phone's record was complete up to: every event the
 * app had been given by then is in this batch or an earlier one, so no exit by then means the
 * beacon was still in range. That holds for when the app was given each event, which is
 * detail.delivered, not t: a beacon event's t is when it happened, and iOS may hand it to the
 * app later, so one can still arrive with a t before an earlier as_of. An analysis that asks
 * "any exit by as_of?" compares as_of with a beacon event's detail.delivered.
 */
export const PresenceEventsRequest = z.object({
  as_of: z.optional(unixTime),
  events: z.array(PresenceEvent).check(z.maxLength(MAX_PRESENCE_BATCH)),
});

/** The most events one GET /api/presence/events page returns. */
export const PRESENCE_EXPORT_PAGE = 5000;

/**
 * GET /api/presence/events: the range, in Unix seconds (from inclusive, to exclusive), and the
 * previous page's `next` cursor for the page after it.
 */
export const PresenceExportQuery = z.object({
  from: z.optional(z.string()),
  to: z.optional(z.string()),
  after: z.optional(z.string()),
});

export type PresenceEvent = z.input<typeof PresenceEvent>;
export type PresenceEventsRequest = z.input<typeof PresenceEventsRequest>;
export type PresenceExportQuery = z.input<typeof PresenceExportQuery>;
