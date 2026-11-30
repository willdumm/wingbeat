/**
 * Settings > Trackers: the rows, the tracker types, the forms' request bodies and Test Feed, and
 * what follows an edit (assigning existing flights, a cleared access code). The history import
 * is tracker-import.ts.
 */
import { fmtTzDateTime } from '../time';
import { plural } from '../format';
import { ApiHttpError } from '../api/client';
import type { ApplyAssignmentRequest, TestFeedRequest, TrackerCreateRequest, TrackerUpdateRequest } from '../api/trackers-requests';
import type { TestFeedResponse } from '../api/trackers';

/** Under a tracker's name: its type, then its aircraft and pilot if it has them ("inreach · N123AB · Sam Lee"). */
export function trackerDetail(
  t: { type: string; assigned_aircraft: string | null; assigned_pilot: number | null },
  pilots: { id: number; name: string }[],
): string {
  const parts = [t.type];
  if (t.assigned_aircraft) parts.push(t.assigned_aircraft);
  const pilot = t.assigned_pilot == null ? undefined : pilots.find((p) => p.id === t.assigned_pilot);
  if (pilot) parts.push(pilot.name);
  return parts.join(' · ');
}

/**
 * What a tracker's Aircraft and Pilot fields offer, besides none: every aircraft, and the
 * active pilots plus the tracker's own (tracker null: the add form's). An empty list means the
 * form has no such field, and its request leaves that assignment out.
 */
export function trackerAssignable<A, P extends { id: number; active: number | boolean }>(
  aircraft: A[],
  pilots: P[],
  tracker: { assigned_pilot: number | null } | null,
): { aircraft: A[]; pilots: P[] } {
  return { aircraft, pilots: pilots.filter((p) => p.active || p.id === tracker?.assigned_pilot) };
}

/**
 * A tracker form's fields. accessCode: the one typed in ('' leaves the stored one alone, or
 * sends none). aircraft and pilot are undefined when the form has no such field (trackerAssignable).
 */
export interface TrackerFields {
  name: string;
  sourceUrl: string;
  accessCode: string;
  aircraft?: string | null;
  pilot?: number | null;
}

/** The edit form's PUT body (every field it shows), or null while the name or the feed URL is blank. */
export function trackerUpdateRequest(f: TrackerFields): (TrackerUpdateRequest & { name: string; source_url: string }) | null {
  const name = f.name.trim(), source_url = f.sourceUrl.trim();
  if (!name || !source_url) return null;
  const body: TrackerUpdateRequest & { name: string; source_url: string } = { name, source_url };
  if (f.accessCode) body.credentials = { password: f.accessCode };
  if (f.aircraft !== undefined) body.assigned_aircraft = f.aircraft;
  if (f.pilot !== undefined) body.assigned_pilot = f.pilot;
  return body;
}

/** The add form's POST body for a tracker of type, or null while the type, the name or the feed URL is blank. */
export function trackerCreateRequest(type: string, f: TrackerFields): TrackerCreateRequest | null {
  const body = trackerUpdateRequest(f);
  const t = type.trim().toLowerCase();
  return body && t ? { ...body, type: t } : null;
}

/**
 * What the add form asks before adding a tracker whose Aircraft or Pilot field is left at none
 * (polling starts right away and stamps positions with the assignment), or null.
 */
export function trackerCreateQuestion(body: TrackerCreateRequest, assignable: { aircraft: unknown[]; pilots: unknown[] }): string | null {
  const missing: string[] = [];
  if (assignable.aircraft.length && !body.assigned_aircraft) missing.push('aircraft');
  if (assignable.pilots.length && body.assigned_pilot == null) missing.push('pilot');
  return missing.length
    ? 'No ' + missing.join(' or ') + ' selected. Flights from this tracker will be saved without one until you assign it. Add anyway?'
    : null;
}

/** Test Feed's POST body: only an access code typed into the form, or null while the feed URL is blank. */
export function testFeedRequest(f: Pick<TrackerFields, 'sourceUrl' | 'accessCode'>): TestFeedRequest | null {
  const source_url = f.sourceUrl.trim();
  if (!source_url) return null;
  return f.accessCode ? { source_url, credentials: { password: f.accessCode } } : { source_url };
}

/** A tracker type: its name, how to find its feed URL (steps, then a note), and whether its feed takes an access code. */
interface TrackerTypeInfo { name: string; urlSteps: readonly string[]; urlNote: string; accessCode: boolean }

/**
 * The tracker types, by `type`: the name shown for it, and how to find its feed URL (steps, then
 * a note). InReach is the only one, so it's what a new tracker is.
 */
export const TRACKER_TYPES = {
  inreach: {
    name: 'InReach',
    urlSteps: [
      'Log in to explore.garmin.com and click MAPSHARE.',
      'Make sure MapShare is toggled on.',
      'Click MapShare Settings to find or set your Access Code (it can be left blank).',
      'Click Feeds → copy the Raw KML Data link. It looks like https://share.garmin.com/Feed/Share/yourname.',
      'Enter this as the MapShare URL, and enter the access code if one is set.',
    ],
    urlNote: 'If you have a professional account or LiveTrack, see the Garmin documentation or contact the site admin.',
    accessCode: true,
  },
} as const satisfies Readonly<Record<string, TrackerTypeInfo>>;
export type TrackerType = keyof typeof TRACKER_TYPES;
export const NEW_TRACKER_TYPE: TrackerType = 'inreach';

/** A tracker's type as the server sends it (any string: a newer server's may be unknown here). */
const trackerTypeInfo = (type: string): TrackerTypeInfo | undefined =>
  Object.prototype.hasOwnProperty.call(TRACKER_TYPES, type) ? TRACKER_TYPES[type as TrackerType] : undefined;

/** A tracker type's name, or the type itself for one this build doesn't know. */
export const trackerTypeName = (type: string): string => trackerTypeInfo(type)?.name ?? type;

/** Whether a tracker type's feed takes an access code (the form's Access Code field). */
export const trackerHasAccessCode = (type: string): boolean => !!trackerTypeInfo(type)?.accessCode;

/** How to find a tracker type's feed URL, as numbered lines of plain text ('' for an unknown type). */
export function trackerUrlHelp(type: string): string {
  const t = trackerTypeInfo(type);
  return t ? [...t.urlSteps.map((s, i) => `${i + 1}. ${s}`), t.urlNote].join('\n') : '';
}

/** Test Feed's status line before it can run. */
export const TEST_FEED_NO_URL = 'Enter the MapShare URL first.';

/** Test Feed's status line while it runs. */
export const TEST_FEED_CHECKING = 'Checking the feed…';

const feedDidntWork = (why: string) =>
  'The feed didn’t work: ' + why + '. Check the URL and, if the MapShare page has one, the password.';

/** Test Feed's status line for the server's answer (a feed that fails is a 200 with ok false). */
export function testFeedResult(tz: string, r: TestFeedResponse): string {
  if (!r.ok) return feedDidntWork(r.error);
  if (r.points === 0 || r.latest == null) return 'The feed works, but it has no positions from the last 30 days.';
  return 'The feed works: ' + plural(r.points, 'position', 'positions') + ' in the last 30 days, latest ' + fmtTzDateTime(tz, r.latest) + '.';
}

/** Test Feed's status line when the request failed: refused (no URL, a private address, …), or never answered. */
export const testFeedError = (err: unknown): string =>
  err instanceof ApiHttpError ? feedDidntWork(err.message) : 'Couldn’t reach the server.';

/**
 * The assignments an edit gives the tracker that it didn't have (a new aircraft or pilot,
 * not a cleared one), whose flights without one Settings offers to give it too.
 */
export function trackerAssignmentsAdded(
  tracker: { assigned_aircraft: string | null; assigned_pilot: number | null },
  body: TrackerUpdateRequest,
): { aircraft: boolean; pilot: boolean } {
  return {
    aircraft: !!body.assigned_aircraft && body.assigned_aircraft !== tracker.assigned_aircraft,
    pilot: body.assigned_pilot != null && body.assigned_pilot !== tracker.assigned_pilot,
  };
}

/** A tracker's name and assignments after an update with body: what the body leaves out is kept. */
export function trackerAfterUpdate(
  tracker: { name: string; assigned_aircraft: string | null; assigned_pilot: number | null },
  body: TrackerUpdateRequest,
): { name: string; assigned_aircraft: string | null; assigned_pilot: number | null } {
  return {
    name: body.name ?? tracker.name,
    assigned_aircraft: body.assigned_aircraft !== undefined ? body.assigned_aircraft : tracker.assigned_aircraft,
    assigned_pilot: body.assigned_pilot !== undefined ? body.assigned_pilot : tracker.assigned_pilot,
  };
}

/**
 * After an edit added an assignment (trackerAssignmentsAdded), what to ask before giving it to
 * the tracker's flights that have none (GET .../unassigned's counts), and the request that
 * does; null when no such flight would change. tracker has its new assignments.
 */
export function applyAssignmentOffer(
  tracker: { name: string; assigned_aircraft: string | null; assigned_pilot: number | null },
  added: { aircraft: boolean; pilot: boolean },
  counts: { without_aircraft: number; without_pilot: number },
  pilots: { id: number; name: string }[],
): { message: string; request: Required<ApplyAssignmentRequest> } | null {
  const aircraft = added.aircraft && counts.without_aircraft > 0;
  const pilot = added.pilot && counts.without_pilot > 0;
  const n = Math.max(aircraft ? counts.without_aircraft : 0, pilot ? counts.without_pilot : 0);
  if (n === 0) return null;
  const parts: string[] = [];
  if (aircraft) parts.push(tracker.assigned_aircraft!);
  if (pilot) parts.push(pilots.find((p) => p.id === tracker.assigned_pilot)?.name ?? 'the pilot');
  return {
    message: plural(n, 'existing flight', 'existing flights') + ' from ' + tracker.name +
      (n === 1 ? ' has' : ' have') + ' no aircraft or pilot. Assign ' + (n === 1 ? 'it' : 'them') +
      ' to ' + parts.join(' / ') + ' too?',
    request: { aircraft, pilot },
  };
}

/** Shown after an edit whose PUT answered credentials_cleared. */
export const TRACKER_CREDENTIALS_CLEARED = 'The feed moved to a different site, so its saved access code was removed. ' +
  'Edit the tracker again and re-enter the access code if it needs one.';

/** The question before deleting a tracker. */
export const trackerDeleteQuestion = (t: { name: string }): string =>
  'Delete ' + t.name + '? Historical data is preserved but the tracker will be hidden.';
