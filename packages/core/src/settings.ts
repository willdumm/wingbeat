/**
 * The settings page's logic: the tracker history import's month windows and default start
 * date, in operator days; the warning before a timezone change moves the duty log's records
 * (docs/mobile-app-plan.md, "Times and the operator's timezone"); the Account page's device
 * and email rows and request bodies; the Pilots page's rows and name; and the Aircraft page's
 * rows, its add form and an aircraft's name (its meters are maintenance.ts's). The modal itself,
 * and its requests (api/settings.ts, api/trackers.ts, …), stay with the page.
 */
import { dutyDefaultOn, type DefaultDuty } from './duty';
import { fmtTzDate, tzAddMonths, tzDateKey, tzShortMonthLabel, unixToTzDateStr } from './time';
import type { SessionRenameRequest } from './api/me-requests';
import type { EmailAddRequest } from './api/users-requests';
import type { PilotCreateRequest } from './api/pilots-requests';
import type { AircraftCreateRequest } from './api/aircraft-requests';

/** One import request: d1 to d2 (YYYY-MM-DD; d2 null: to now), labeled with d1's month ("Oct 2026"). */
export interface ImportWindow {
  d1: string;
  d2: string | null;
  label: string;
}

/**
 * The windows that import a tracker's history from the date key from to today (the
 * operator's): from to the first of the next month, then a month at a time, the last one
 * open-ended. Oldest first, since the feed returns everything after d1 when it isn't
 * bounded. Empty when from is after today.
 */
export function importWindows(tz: string, now: number, from: string): ImportWindow[] {
  const today = unixToTzDateStr(tz, now);
  const windows: ImportWindow[] = [];
  let start = from;
  while (start <= today) {
    const y = +start.slice(0, 4), m = +start.slice(5, 7);
    const [ny, nm] = tzAddMonths(y, m, 1);
    const next = tzDateKey(ny, nm, 1);
    windows.push({ d1: start, d2: next <= today ? next : null, label: tzShortMonthLabel(y, m) });
    start = next;
  }
  return windows;
}

/** The import form's default start: a year before today (Feb 29 → Mar 1). */
export function importDefaultFrom(tz: string, now: number): string {
  const [y, m, d] = unixToTzDateStr(tz, now).split('-').map(Number);
  return new Date(Date.UTC(y - 1, m - 1, d)).toISOString().slice(0, 10);
}

/** The duty records a timezone change would move (GET /api/settings/duty-records). */
export interface DutyRecordCounts {
  duty_days: number;
  default_duties: number;
}

const plural = (n: number, one: string, many: string) => n.toLocaleString('en-US') + ' ' + (n === 1 ? one : many);

/**
 * What Settings > General asks before saving the timezone `to` in place of `from`, or null when
 * there's nothing to warn about (the same zone, or no duty records). Duty days and default
 * duties are stored as dates and wall-clock times in the operator's timezone, so a change
 * re-reads them in the new one.
 */
export function timezoneChangeWarning(from: string, to: string, counts: DutyRecordCounts): string | null {
  if (from === to) return null;
  const parts: string[] = [];
  if (counts.duty_days) parts.push(plural(counts.duty_days, 'duty day', 'duty days'));
  if (counts.default_duties) parts.push(plural(counts.default_duties, 'default duty entry', 'default duty entries'));
  if (!parts.length) return null;
  return 'The duty log has ' + parts.join(' and ') + ', stored as dates and times in ' + from + '. ' +
    'After the change they’re read in ' + to + ': a duty start of 08:00 stays 08:00, now in ' + to +
    ', and flights near midnight can move to a different day, which changes that day’s flight time and rest. ' +
    'Change the timezone to ' + to + ' anyway?';
}

// ── Account: the user's devices and email addresses ──

/** A device's name in its row, and in the sign-out confirmation. */
export const deviceLabel = (session: { device_name: string | null }): string => session.device_name ?? 'Unnamed device';

/** Under a device's name: when it was last used (its session's last_seen_at). */
export const deviceDetail = (tz: string, session: { last_seen_at: number }): string =>
  'Last seen ' + fmtTzDate(tz, session.last_seen_at);

/** The rename's PATCH body: the name trimmed, where an empty one clears it. */
export const deviceRenameRequest = (name: string): SessionRenameRequest => ({ device_name: name.trim() });

/** Under an address sent a link that hasn't been opened yet. */
export const pendingEmailDetail = (tz: string, pending: { expires_at: number }): string =>
  'Verification link sent · Expires ' + fmtTzDate(tz, pending.expires_at);

/** The POST body that sends an address its link, or null for a blank field (nothing to send). */
export function emailAddRequest(input: string): EmailAddRequest | null {
  const email = input.trim();
  return email ? { email } : null;
}

// ── Pilots ──

/** Under a pilot's name: the default duty in force today; its dated list is edited from the duty log. */
export function pilotDetail(tz: string, now: number, pilot: { default_duties: DefaultDuty[] }): string {
  const def = dutyDefaultOn(pilot.default_duties, unixToTzDateStr(tz, now));
  return def ? 'Default duty ' + def.duty_start + '–' + def.duty_end : '';
}

/** A pilot's name as adding or renaming one sends it, trimmed, or null for a blank field (nothing to send). */
export function pilotNameRequest(input: string): Required<PilotCreateRequest> | null {
  const name = input.trim();
  return name ? { name } : null;
}

// ── Aircraft ──

/** An aircraft as its row, page title and pickers show it: the tail, then its name if it has one ("N123AB – Cub"). */
export const aircraftLabel = (a: { tail_number: string; name: string | null }): string =>
  a.tail_number + (a.name ? ' – ' + a.name : '');

/** An aircraft's name as the add form and its page send it: trimmed, where a blank one is null (no name). */
export const aircraftNameInput = (input: string): string | null => input.trim() || null;

/** The add form's POST body: the tail trimmed and upper-cased, or null for a blank tail (nothing to send). */
export function aircraftAddRequest(tail: string, name: string): Required<AircraftCreateRequest> | null {
  const tail_number = tail.trim().toUpperCase();
  return tail_number ? { tail_number, name: aircraftNameInput(name) } : null;
}
