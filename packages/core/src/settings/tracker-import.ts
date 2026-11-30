/**
 * A tracker's history import (Settings > Trackers > Import history): its month windows and default
 * start date, in operator days, the form's warning, and the run with its status lines.
 */
import { tzAddMonths, tzDateKey, tzShortMonthLabel, unixToTzDateStr } from '../time';
import { plural } from '../format';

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

/** What the import form says it does. */
export const TRACKER_IMPORT_ABOUT = 'Fetches older positions from this tracker’s feed and builds flights from them. ' +
  'Positions already stored are skipped, and no notifications are sent.';

/**
 * The import form's warning when the tracker has no aircraft or pilot for flights it imports
 * (only one the operator has some of), or null.
 */
export function trackerImportWarning(
  tracker: { assigned_aircraft: string | null; assigned_pilot: number | null },
  have: { aircraft: unknown[]; pilots: unknown[] },
): string | null {
  const missing: string[] = [];
  if (have.aircraft.length > 0 && !tracker.assigned_aircraft) missing.push('aircraft');
  if (have.pilots.length > 0 && tracker.assigned_pilot == null) missing.push('pilot');
  if (missing.length === 0) return null;
  return 'This tracker has no ' + missing.join(' or ') + ' assigned, so imported flights will be saved without one. Assign it with Edit first.';
}

/**
 * What an import's run (runTrackerImport) does to the outside, which each client supplies: its
 * requests, the flight cache, the clock, whether its form is still open, and its status line.
 */
export interface TrackerImportSteps {
  /** POST .../import for one window. */
  importWindow: (w: ImportWindow) => Promise<{ inserted: number }>;
  /** Drops the flight cache, so imported flights are downloaded (after an import that added positions). */
  clearCache: () => Promise<void>;
  /** POST .../geocode: labels a dozen flights, and answers how many are left. */
  geocode: () => Promise<{ remaining: number }>;
  wait: (ms: number) => Promise<void>;
  /** True once the form is closed: the run stops (clearing the cache if it added positions), and its status line isn't set again. */
  cancelled: () => boolean;
  status: (text: string) => void;
}

/** The pause between geocode rounds, paced for the public Overpass API. */
export const IMPORT_GEOCODE_PAUSE_MS = 20_000;
/** Geocode rounds in a row without fewer flights left before labeling stops. */
const IMPORT_GEOCODE_MAX_STALLS = 3;

const positions = (n: number) => plural(n, 'position', 'positions');
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Imports a tracker's history in windows (importWindows), then labels its flights' origins and
 * destinations until none are left, the lookup stops making progress, or the run is cancelled,
 * keeping the status line up to date. Resolves with the d1 to run it again from when a window
 * failed (the status line says so), else null. Positions it added clear the flight cache, even
 * when it stops early.
 */
export async function runTrackerImport(windows: ImportWindow[], steps: TrackerImportSteps): Promise<string | null> {
  let total = 0;
  const clearIfAdded = () => (total > 0 ? steps.clearCache().catch(() => {}) : Promise.resolve());
  for (const w of windows) {
    if (steps.cancelled()) { await clearIfAdded(); return null; }
    steps.status('Importing ' + w.label + '… ' + positions(total) + ' so far');
    try {
      total += (await steps.importWindow(w)).inserted ?? 0;
    } catch (err) {
      await clearIfAdded();
      if (steps.cancelled()) return null;
      steps.status('Import stopped at ' + w.label + ': ' + errorText(err) + '. ' + positions(total) + ' imported; run it again from that month to continue.');
      return w.d1;
    }
  }
  await clearIfAdded();
  await drainGeocoding(steps, positions(total) + ' imported. ');
  return null;
}

/** Labels the imported flights (runTrackerImport); summary starts each status line. */
async function drainGeocoding(steps: TrackerImportSteps, summary: string): Promise<void> {
  let last: number | null = null;
  let stalls = 0;
  while (!steps.cancelled()) {
    let remaining: number;
    try {
      remaining = (await steps.geocode()).remaining;
    } catch {
      if (last !== null) break;
      if (!steps.cancelled()) steps.status(summary + 'Couldn’t label the flights. You can run the import again later to retry.');
      return;
    }
    if (steps.cancelled()) return;
    if (remaining === 0) { steps.status(summary + 'All flights are labeled.'); return; }
    stalls = last !== null && remaining >= last ? stalls + 1 : 0;
    last = remaining;
    if (stalls >= IMPORT_GEOCODE_MAX_STALLS) break;
    steps.status(summary + 'Labeling flight origins and destinations: ' + plural(remaining, 'flight', 'flights') + ' left. ' +
      'This is paced for the public place-lookup service, so keep this open; closing it pauses labeling.');
    await steps.wait(IMPORT_GEOCODE_PAUSE_MS);
  }
  if (steps.cancelled() || last === null) return;
  steps.status(summary + plural(last, 'flight is', 'flights are') + ' still unlabeled (the place lookup found nothing nearby or is rate-limited). You can run the import again later to retry.');
}
