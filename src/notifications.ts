import { Tenant } from './types';
import { checkPublicHttpsUrl } from './safe-fetch';
import { loadSettings } from './settings';
import { toKnots, toFeet, formatLocalDateTime } from './shared/format';
import { sendAppPushes, subscribedDevices, wantsTimeSensitive } from './app-push';
import { pushChannel, TRACKER_PUSH_CATEGORY, type TrackerPushEvent } from '@wingbeat/core/api/push-requests';

interface BaseNotificationEvent {
  tracker_id: number;
  tracker_name: string;
  time: number;
  lat: number;
  lon: number;
  // Already-computed label (dashboard-style, e.g. "1.2 miles E of Red Lake") — see
  // computeLiveLabel/resolveRefPoint in geocoding.ts. Null when no reference point is
  // known yet (e.g. brand-new tenant with nothing geocoded).
  location_label: string | null;
  // Speed/altitude at the time of the event. For takeoff this is the most recent point
  // (not the takeoff point itself — see poller.ts's processNotifications), for everything
  // else it's the point the event is anchored to (e.g. the last point seen before a gap).
  // Null when the feed didn't report a value.
  velocity_kmh: number | null;
  elevation_m: number | null;
  mapshare_url: string | null;
  instance_url: string;
}

export type NotificationEvent =
  | (BaseNotificationEvent & { type: 'takeoff' })
  | (BaseNotificationEvent & { type: 'landing' })
  | (BaseNotificationEvent & { type: 'gap'; gap_minutes: number })
  | (BaseNotificationEvent & { type: 'gap_resolved'; gap_minutes: number })
  | (BaseNotificationEvent & { type: 'gap_timeout'; gap_minutes: number });

/**
 * The stored subscription key for an event. `gap_resolved` and `gap_timeout` ride the
 * `gap` subscription — each closes out a run of gap alerts, so anyone who got the alerts
 * should hear that they've ended without editing existing targets (whose stored events
 * lists predate these types).
 */
function subscriptionKey(eventType: NotificationEvent['type']): TrackerPushEvent {
  return eventType === 'gap_resolved' || eventType === 'gap_timeout' ? 'gap' : eventType;
}

interface NotificationTarget {
  id: number;
  type: string; // 'webhook' | 'pushover'
  url: string;
  pushover_user_key: string | null;
  events: string;
}

/** How a tracker is identified in a notification (core's, as the status cards name it). */
export { trackerLabel } from '@wingbeat/core/live';

/**
 * Converts a stored InReach MapShare feed URL (the "Raw KML Data" link, e.g.
 * `https://share.garmin.com/Feed/Share/yourname`) into the human-viewable MapShare page
 * (`https://share.garmin.com/yourname`) — same transform the dashboard's location popup
 * uses for its "Open Garmin MapShare" link. Falls back to the feed URL itself if it doesn't
 * match the expected `/Feed/Share/` shape (e.g. a future non-InReach tracker type).
 */
export function mapshareUrl(sourceUrl: string): string | null {
  try {
    const u = new URL(sourceUrl);
    u.pathname = u.pathname.replace(/^\/Feed\/Share\//i, '/');
    u.search = '';
    return u.toString();
  } catch {
    return null;
  }
}

// ── Shared message formatting (used by every delivery mechanism) ─────────────

export function eventTitle(event: NotificationEvent): string {
  switch (event.type) {
    case 'takeoff': return `${event.tracker_name} took off`;
    case 'landing': return `${event.tracker_name} landed`;
    case 'gap': return `${event.tracker_name}: signal gap`;
    case 'gap_resolved': return `${event.tracker_name}: signal restored`;
    case 'gap_timeout': return `${event.tracker_name}: gap alerts stopped`;
  }
}

// Notifications have no browser to pick up an implicit local zone (the way the dashboard's
// fmtTime/fmtDay do), so they render in the tenant's configured operating timezone (Settings
// → General) via formatLocalDateTime — see shared/format.ts.
function formatSpeedAlt(velocity_kmh: number | null, elevation_m: number | null): string | null {
  const parts: string[] = [];
  if (velocity_kmh != null) parts.push(toKnots(velocity_kmh));
  if (elevation_m != null) parts.push(toFeet(elevation_m));
  return parts.length > 0 ? parts.join(', ') : null;
}

/** links: false leaves out the MapShare and tracker links (an app push opens the app instead). */
export function eventMessage(event: NotificationEvent, timezone: string, { links: withLinks = true } = {}): string {
  const coords = `${event.lat.toFixed(3)}, ${event.lon.toFixed(3)}`;
  const loc = event.location_label ? `${event.location_label} (${coords})` : coords;
  const time = formatLocalDateTime(event.time, timezone);
  const speedAlt = formatSpeedAlt(event.velocity_kmh, event.elevation_m);
  const speedAltSuffix = speedAlt ? ` (${speedAlt})` : '';
  const links = [
    event.mapshare_url ? `MapShare: ${event.mapshare_url}` : null,
    `Tracker: ${event.instance_url}`,
  ].filter(Boolean).join(' — ');
  const linksSuffix = withLinks ? ` ${links}` : '';

  if (event.type === 'gap') {
    return `No location update for ${event.gap_minutes} min while in flight (last seen ${time} near ${loc}${speedAltSuffix}).${linksSuffix}`;
  }
  if (event.type === 'gap_timeout') {
    return `No location update for ${event.gap_minutes} min (last seen ${time} near ${loc}${speedAltSuffix}). Treating the flight as ended and stopping signal-gap alerts.${linksSuffix}`;
  }
  if (event.type === 'gap_resolved') {
    return `Location updates resumed after a ${event.gap_minutes} min gap, near ${loc} at ${time}${speedAltSuffix}.${linksSuffix}`;
  }
  return `${event.type === 'takeoff' ? 'Takeoff' : 'Landing'} detected near ${loc} at ${time}${speedAltSuffix}.${linksSuffix}`;
}

/**
 * Sends each event to every active target subscribed to its type, and as an app push to
 * every subscribed device. Takes the whole batch so the webhooks table is read once
 * per poll, not once per event (a short flight can produce takeoff+landing in a single
 * batch). Best-effort per-target: failures are recorded, never thrown, and neither delivery
 * path can hold up or fail the other.
 */
export async function dispatchNotifications(tenant: Tenant, events: NotificationEvent[]): Promise<void> {
  if (events.length === 0) return;
  // Read only once a path has somewhere to send (most tenants have neither), and then once.
  let settings: ReturnType<typeof loadSettings> | null = null;
  const timezone = async () => (await (settings ??= loadSettings(tenant))).timezone;
  const outcomes = await Promise.allSettled([
    sendWebhooks(tenant, events, timezone),
    sendEventPushes(tenant, events, timezone),
  ]);
  for (const o of outcomes) if (o.status === 'rejected') console.error('Notification delivery failed:', String(o.reason));
}

/**
 * An app push's title and text: the event's, without links (a push opens the app, and its
 * View on Map / Open MapShare actions stand in for them). The showcase's phone mockup uses
 * it too, so the docs site shows what a phone receives.
 */
export function appPushText(event: NotificationEvent, timezone: string): { title: string; body: string } {
  return { title: eventTitle(event), body: eventMessage(event, timezone, { links: false }) };
}

async function sendEventPushes(tenant: Tenant, events: NotificationEvent[], getTimezone: () => Promise<string>): Promise<void> {
  if (!tenant.expoAccessToken) return;
  const timezone = await getTimezone();
  const pushes = [];
  for (const event of events) {
    const key = subscriptionKey(event.type);
    const devices = await subscribedDevices(tenant, key, event.tracker_id);
    const push = {
      ...appPushText(event, timezone),
      // host: which of the app's accounts it's for; mapshare_url, for Open MapShare.
      data: {
        type: event.type, tracker_id: event.tracker_id, host: tenant.host,
        ...(event.mapshare_url ? { mapshare_url: event.mapshare_url } : {}),
      },
      channelId: pushChannel(key),
      ...(event.mapshare_url ? { categoryId: TRACKER_PUSH_CATEGORY } : {}),
    };
    // Each device chooses which events are Time Sensitive (POST /api/me/push-devices).
    for (const timeSensitive of [true, false]) {
      const these = devices.filter((d) => wantsTimeSensitive(d, key) === timeSensitive);
      if (these.length > 0) pushes.push({ devices: these, push: { ...push, timeSensitive } });
    }
  }
  await sendAppPushes(tenant, pushes);
}

async function sendWebhooks(tenant: Tenant, events: NotificationEvent[], getTimezone: () => Promise<string>): Promise<void> {
  const { results } = await tenant.db.prepare(
    'SELECT id, type, url, pushover_user_key, events FROM webhooks WHERE active = 1'
  ).all<NotificationTarget>();
  if (results.length === 0) return;
  const timezone = await getTimezone();

  const subscribed = (w: NotificationTarget, eventType: string): boolean => {
    try {
      return (JSON.parse(w.events) as string[]).includes(eventType);
    } catch {
      return false;
    }
  };

  for (const event of events) {
    const targets = results.filter((w) => subscribed(w, subscriptionKey(event.type)));
    if (targets.length === 0) continue;
    await Promise.allSettled(targets.map((t) => sendTarget(tenant, t, event, timezone)));
  }
}

async function sendTarget(tenant: Tenant, target: NotificationTarget, event: NotificationEvent, timezone: string): Promise<void> {
  if (target.type === 'pushover') return sendPushover(tenant, target, event, timezone);
  return sendGenericWebhook(tenant, target, event, timezone);
}

async function sendGenericWebhook(tenant: Tenant, target: NotificationTarget, event: NotificationEvent, timezone: string): Promise<void> {
  try {
    // Re-checked at send time too: rows saved before the https-only rule may be http://.
    const check = checkPublicHttpsUrl(target.url, { ownHost: tenant.host });
    if (!check.ok) throw new Error(check.error);
    const res = await fetch(check.url.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      // title/message are plain-text convenience fields for receivers (Slack/Discord-style
      // incoming webhooks, simple relays, ...) that don't want to parse the structured event.
      body: JSON.stringify({ ...event, title: eventTitle(event), message: eventMessage(event, timezone) }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel().catch(() => {});
    // Redirects aren't followed (the target could bounce us anywhere); a 3xx is a failure.
    const redirected = res.status >= 300 && res.status < 400;
    await recordDelivery(tenant, target.id, res.status, redirected ? 'Webhook URL redirected; redirects are not followed' : null);
  } catch (err) {
    await recordDelivery(tenant, target.id, null, String(err).slice(0, 500));
  }
}

async function sendPushover(tenant: Tenant, target: NotificationTarget, event: NotificationEvent, timezone: string): Promise<void> {
  try {
    const { pushover_api_token: token } = await loadSettings(tenant);
    if (!token) throw new Error('Pushover API token is not configured (Settings → Notifications)');

    const body = new URLSearchParams({
      token,
      user: target.pushover_user_key ?? '',
      title: eventTitle(event),
      message: eventMessage(event, timezone),
    });
    const res = await fetch('https://api.pushover.net/1/messages.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });

    if (res.ok) {
      await recordDelivery(tenant, target.id, res.status, null);
    } else {
      // Pushover's error body (JSON {status:0, errors:[...]}) is far more useful for
      // debugging a bad token/user-key than a bare status code.
      const text = await res.text().catch(() => '');
      await recordDelivery(tenant, target.id, res.status, text.slice(0, 500));
    }
  } catch (err) {
    await recordDelivery(tenant, target.id, null, String(err).slice(0, 500));
  }
}

async function recordDelivery(tenant: Tenant, id: number, status: number | null, error: string | null): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await tenant.db.prepare(
    'UPDATE webhooks SET last_triggered_at = ?, last_status = ?, last_error = ? WHERE id = ?'
  ).bind(now, status, error, id).run();
}
