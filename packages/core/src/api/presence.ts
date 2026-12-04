/**
 * The presence route group (passive matching, iteration 1: docs/mobile-app-plan.md,
 * Decision 5): the beacon configuration the app monitors for, the phone's upload of what it
 * observed, and the admin export the analysis reads. The request schemas are in
 * presence-requests.ts. Response objects allow unknown keys, so an instance may add fields
 * without breaking older clients.
 */
import * as z from 'zod/mini';
import type { ApiClient } from './client';
import { PRESENCE_EVENT_KINDS, type PresenceEventsRequest } from './presence-requests';

export {
  PRESENCE_EVENT_KINDS, BEACON_ID_MAX, BEACON_UUID_RE, MAX_PRESENCE_BATCH, PRESENCE_EXPORT_PAGE, parseBeaconId,
  type PresenceEventKind, type PresenceEvent, type PresenceEventsRequest,
} from './presence-requests';

/** An aircraft with a beacon. */
export const PresenceBeacon = z.looseObject({
  minor: z.number(),
  tail_number: z.string(),
  name: z.nullable(z.string()),
});

/**
 * GET /api/presence/config (any signed-in user): the fleet's iBeacon UUID and major (null
 * until an admin sets them in Settings → General) and each beacon's aircraft.
 */
export const PresenceConfigResponse = z.looseObject({
  uuid: z.nullable(z.string()),
  major: z.nullable(z.number()),
  beacons: z.array(PresenceBeacon),
});

/** POST /api/presence/events: how many of the batch's events were new (a retry stores none). */
export const PresenceUploadResponse = z.looseObject({
  ok: z.literal(true),
  stored: z.number(),
});

/** A stored event, with who sent it. kind 'as_of' is an upload's as_of (its t). */
export const StoredPresenceEvent = z.looseObject({
  id: z.number(),
  user_id: z.number(),
  user_name: z.nullable(z.string()),
  session_id: z.nullable(z.number()),
  client_event_id: z.string(),
  kind: z.union([z.enum(PRESENCE_EVENT_KINDS), z.literal('as_of')]),
  t: z.number(),
  minor: z.nullable(z.number()),
  aircraft_tail: z.nullable(z.string()),
  lat: z.nullable(z.number()),
  lon: z.nullable(z.number()),
  accuracy_m: z.nullable(z.number()),
  rssi: z.nullable(z.number()),
  battery: z.nullable(z.number()),
  detail: z.nullable(z.record(z.string(), z.unknown())),
  received_at: z.number(),
});

/**
 * GET /api/presence/events?from&to&after (admins): the range's events, oldest first, a page at a
 * time; next is the cursor for the page after this one (null on the last).
 */
export const PresenceExportResponse = z.looseObject({
  from: z.number(),
  to: z.number(),
  next: z.nullable(z.string()),
  events: z.array(StoredPresenceEvent),
});

export type PresenceBeacon = z.infer<typeof PresenceBeacon>;
export type PresenceConfigResponse = z.infer<typeof PresenceConfigResponse>;
export type PresenceUploadResponse = z.infer<typeof PresenceUploadResponse>;
export type StoredPresenceEvent = z.infer<typeof StoredPresenceEvent>;
export type PresenceExportResponse = z.infer<typeof PresenceExportResponse>;

/** The beacons to monitor for. */
export function getPresenceConfig(client: ApiClient): Promise<PresenceConfigResponse> {
  return client.get('/api/presence/config', PresenceConfigResponse);
}

/** Uploads a batch of the phone's queue (again is harmless). */
export function uploadPresenceEvents(client: ApiClient, body: PresenceEventsRequest): Promise<PresenceUploadResponse> {
  return client.write('POST', '/api/presence/events', body, PresenceUploadResponse);
}

/** One page of every user's events from `from` up to `to` (Unix seconds), after `after`'s page. */
export function exportPresenceEvents(client: ApiClient, from: number, to: number, after?: string | null): Promise<PresenceExportResponse> {
  const cursor = after ? `&after=${encodeURIComponent(after)}` : '';
  return client.get(`/api/presence/events?from=${from}&to=${to}${cursor}`, PresenceExportResponse);
}
