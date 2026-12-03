/** Settings > Notifications: signal-gap alerts, Pushover's token, and the notification targets' rows and add form. */
import { fmtTzDateTime } from '../time';
import { SETTING_NUMBER_RANGES } from '../api/settings-requests';
import type { Webhook } from '../api/webhooks';
import type { WebhookCreateRequest, WebhookUpdateRequest } from '../api/webhooks-requests';
import type { TrackerPushEvent } from '../api/push-requests';

/** What the signal-gap alerts do, under their fields. */
export const GAP_ALERTS_ABOUT = 'A flight in the air whose tracker goes quiet this long raises a signal-gap alert, repeated about ' +
  'once a minute until updates resume (a final “signal restored”). If the silence outlasts the stop time, the flight is ' +
  'treated as ended and a final “gap alerts stopped” ends the repeats.';

/** The server's stop time when none is saved (src/settings.ts), which the field shows as its placeholder. */
export const GAP_ALERT_STOP_DEFAULT = 60;

/** The signal-gap fields as typed: the minutes before an alert, and before alerts stop (blank: the default). */
export interface GapAlertFields { after: string; stopAfter: string }

export type GapAlertRequest = { gap_alert_minutes: number; gap_alert_stop_minutes?: number };

/**
 * The signal-gap Save's PATCH /api/settings body, or why it can't be sent. A blank stop time
 * isn't sent, which leaves the server's default (it's unset until first saved).
 */
export function gapAlertRequest(f: GapAlertFields): GapAlertRequest | string {
  // Digits only: "1,000" or "5.5" isn't read as some other number of minutes.
  const minutes = (input: string, key: 'gap_alert_minutes' | 'gap_alert_stop_minutes', label: string): number | string => {
    const n = /^\d+$/.test(input.trim()) ? Number(input) : NaN;
    const [min, max] = SETTING_NUMBER_RANGES[key];
    return n >= min && n <= max
      ? n
      : label + ' must be a whole number of minutes from ' + min + ' to ' + max.toLocaleString('en-US') + '.';
  };
  const after = minutes(f.after, 'gap_alert_minutes', 'The alert time');
  if (typeof after === 'string') return after;
  if (f.stopAfter.trim() === '') return { gap_alert_minutes: after };
  const stop = minutes(f.stopAfter, 'gap_alert_stop_minutes', 'The stop time');
  return typeof stop === 'string' ? stop : { gap_alert_minutes: after, gap_alert_stop_minutes: stop };
}

/** Whether saving the fields would change the saved times: a blank stop time keeps the saved one (gapAlertRequest doesn't send it). */
export function gapAlertChanged(saved: GapAlertFields, f: GapAlertFields): boolean {
  const stopAfter = f.stopAfter.trim() || saved.stopAfter.trim();
  return f.after.trim() !== saved.after.trim() || stopAfter !== saved.stopAfter.trim();
}

/** The Pushover token's PATCH /api/settings body (blank clears it). */
export const pushoverTokenRequest = (token: string): { pushover_api_token: string } => ({ pushover_api_token: token.trim() });

export type WebhookType = Webhook['type'];
export type WebhookEvent = TrackerPushEvent;

/** A target's kinds, as the add form offers them. */
export const WEBHOOK_TYPE_CHOICES: { value: WebhookType; label: string }[] = [
  { value: 'webhook', label: 'Webhook' },
  { value: 'pushover', label: 'Pushover' },
];

/** The events a target can get (src/index.ts, NOTIFICATION_EVENT_TYPES), as the add form offers them. */
export const WEBHOOK_EVENT_CHOICES: { value: WebhookEvent; label: string }[] = [
  { value: 'takeoff', label: 'Takeoff' },
  { value: 'landing', label: 'Landing' },
  { value: 'gap', label: 'Signal gap' },
];

/** How Pushover is set up, above its token. */
export const PUSHOVER_ABOUT = 'Pushover setup is two steps. First, register one free application at pushover.net/apps/build ' +
  'and enter its token here: every Pushover target on this instance shares it. Then add a target for each person who ' +
  'should get alerts, using their own Pushover user key (from their pushover.net dashboard), not the token.';

/** What the targets get, above their list. */
export const NOTIFICATION_TARGETS_ABOUT = 'Each target gets takeoff, landing and signal-gap events, as a JSON webhook POST or a Pushover notification.';

/** A target as GET /api/webhooks lists it. */
interface WebhookRowFields {
  type: WebhookType;
  url: string;
  label: string | null;
  events: string;
  last_triggered_at: number | null;
  last_status: number | null;
}

/** A target's name: its label, else its URL (a webhook) or "Pushover". */
export const webhookTitle = (hook: Pick<WebhookRowFields, 'type' | 'url' | 'label'>): string =>
  hook.label || (hook.type === 'pushover' ? 'Pushover' : hook.url);

/** Under a target's name: its kind, its events, and its last delivery. */
export function webhookDetail(tz: string, hook: WebhookRowFields): string {
  let events: string[] = [];
  try { events = JSON.parse(hook.events); } catch { /* listed as none */ }
  const eventsText = events.map((e) => WEBHOOK_EVENT_CHOICES.find((c) => c.value === e)?.label ?? e).join(', ');
  const typeText = WEBHOOK_TYPE_CHOICES.find((c) => c.value === hook.type)?.label ?? hook.type;
  const statusText = hook.last_triggered_at
    ? 'Last: ' + (hook.last_status != null ? 'HTTP ' + hook.last_status : 'failed') + ' at ' + fmtTzDateTime(tz, hook.last_triggered_at)
    : 'Never triggered';
  return typeText + ' · ' + eventsText + ' · ' + statusText;
}

/** The add form's fields as typed; only the type's own target (url or user key) is sent. */
export interface WebhookFields {
  type: WebhookType;
  url: string;
  pushoverUserKey: string;
  label: string;
  events: WebhookEvent[];
}

/** The add form's POST /api/webhooks body, or null with no events or no target to send it to. */
export function webhookCreateRequest(f: WebhookFields): WebhookCreateRequest | null {
  const url = f.url.trim();
  const key = f.pushoverUserKey.trim();
  if (f.events.length === 0 || !(f.type === 'pushover' ? key : url)) return null;
  const label = f.label.trim() || null;
  return f.type === 'pushover'
    ? { type: f.type, pushover_user_key: key, label, events: f.events }
    : { type: f.type, url, label, events: f.events };
}

/** The PUT /api/webhooks/:id body that pauses an active target or resumes a paused one. */
export const webhookToggleRequest = (hook: { active: number | boolean }): WebhookUpdateRequest => ({ active: !hook.active });

/** The question before deleting a target. */
export const webhookDeleteQuestion = (hook: Pick<WebhookRowFields, 'type' | 'url' | 'label'>): string =>
  'Delete ' + webhookTitle(hook) + '? It gets no more notifications.';
