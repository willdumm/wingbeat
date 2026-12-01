/**
 * What the flight list shows open (the dashboard's sidebar, src/dashboard/scripts/flight-list.ts,
 * and the app's Flights tab): flights grouped by month, then by operator day. The newest month
 * opens by itself the first time the list shows it; older months start closed, and stay as the
 * user leaves them. An open month shows its days open, unless the user closed one. While the
 * filter is set (filters' isFilterSet), every month and day is open. Days are keyed by their
 * date, YYYY-MM-DD in the operator's timezone, and months by YYYY-MM.
 */
import { plural } from './format';
import { tzLongMonthLabel } from './time';

/** How many of the newest months open by themselves when the list first shows them. */
export const MONTHS_OPEN_AT_FIRST = 1;

export interface ListOpenState {
  /** The months the list shows open. */
  months: ReadonlySet<string>;
  /** Every month the list has shown, so a month opens by itself only once. */
  seen: ReadonlySet<string>;
  /** The days the user closed (in a month that's open). */
  closedDays: ReadonlySet<string>;
}

/** Before the list has shown anything (and after the flights are reloaded from scratch). */
export const NOTHING_OPEN: ListOpenState = { months: new Set(), seen: new Set(), closedDays: new Set() };

/** The month a day is in: '2026-07' for '2026-07-03'. */
export const monthKeyOf = (dayKey: string): string => dayKey.slice(0, 7);

/** A month heading's title: "July 2026" for '2026-07'. */
export function monthTitle(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return tzLongMonthLabel(y, m);
}

/** A month heading's summary: "42 flights · 63.4 hr", the hours of its completed flights. */
export function monthSummary(flights: readonly { start_time: number; end_time?: number | null }[]): string {
  let secs = 0;
  for (const f of flights) if (f.end_time) secs += f.end_time - f.start_time;
  return plural(flights.length, 'flight', 'flights') + (secs ? ' · ' + (secs / 3600).toFixed(1) + ' hr' : '');
}

/**
 * state once the list shows monthKeys (newest first): of those it hasn't shown before, the
 * newest MONTHS_OPEN_AT_FIRST open. state itself when none is new.
 */
export function withMonthsShown(state: ListOpenState, monthKeys: readonly string[]): ListOpenState {
  const isNew = (key: string) => !state.seen.has(key);
  if (!monthKeys.some(isNew)) return state;
  return {
    ...state,
    months: new Set([...state.months, ...monthKeys.slice(0, MONTHS_OPEN_AT_FIRST).filter(isNew)]),
    seen: new Set([...state.seen, ...monthKeys]),
  };
}

const withKey = (set: ReadonlySet<string>, key: string, on: boolean): ReadonlySet<string> => {
  const next = new Set(set);
  if (on) next.add(key); else next.delete(key);
  return next;
};

/** state with monthKey opened (open) or closed; state itself when it already is. */
export function withMonthOpen(state: ListOpenState, monthKey: string, open: boolean): ListOpenState {
  if (state.months.has(monthKey) === open) return state;
  return { ...state, months: withKey(state.months, monthKey, open) };
}

/** state with dayKey opened (open) or closed within its month; state itself when it already is. */
export function withDayOpen(state: ListOpenState, dayKey: string, open: boolean): ListOpenState {
  if (state.closedDays.has(dayKey) === !open) return state;
  return { ...state, closedDays: withKey(state.closedDays, dayKey, !open) };
}

/** state with dayKey's month and dayKey open, to show a flight on it; state itself when they are. */
export function withDayShown(state: ListOpenState, dayKey: string): ListOpenState {
  return withDayOpen(withMonthOpen(state, monthKeyOf(dayKey), true), dayKey, true);
}

/** Whether the list shows monthKey open. While filtered, every month is. */
export function isMonthOpen(state: ListOpenState, monthKey: string, filtered: boolean): boolean {
  return filtered || state.months.has(monthKey);
}

/** Whether the list shows dayKey open, when its month is. While filtered, every day is. */
export function isDayOpen(state: ListOpenState, dayKey: string, filtered: boolean): boolean {
  return filtered || !state.closedDays.has(dayKey);
}
