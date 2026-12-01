/**
 * What the flight list shows open (the dashboard's sidebar, src/dashboard/scripts/flight-list.ts,
 * and the app's Flights tab): flights grouped by month, then by operator day. The newest
 * DAYS_OPEN_AT_FIRST days and their months open by themselves the first time the list shows
 * them; the rest start closed, and everything stays as the user leaves it. While the filter is set
 * (filters' isFilterSet), every month and day is open. Days are keyed by their
 * date, YYYY-MM-DD in the operator's timezone, and months by YYYY-MM.
 */
import { plural } from './format';
import { tzLongMonthLabel } from './time';

/** How many of the newest days open by themselves when the list first shows them. */
export const DAYS_OPEN_AT_FIRST = 3;

export interface ListOpenState {
  /** The months the list shows open. */
  months: ReadonlySet<string>;
  /** Every month the list has shown, so a month opens by itself only once. */
  seenMonths: ReadonlySet<string>;
  /** The days the list shows open (when their month is). */
  days: ReadonlySet<string>;
  /** Every day the list has shown, so a day opens by itself only once. */
  seenDays: ReadonlySet<string>;
}

/** Before the list has shown anything (and after the flights are reloaded from scratch). */
export const NOTHING_OPEN: ListOpenState = { months: new Set(), seenMonths: new Set(), days: new Set(), seenDays: new Set() };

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

/** set plus those of opening it hasn't seen, and seen plus every key; null when no key is new. */
function withNewOpen(set: ReadonlySet<string>, seen: ReadonlySet<string>, keys: readonly string[], opening: readonly string[]) {
  const isNew = (key: string) => !seen.has(key);
  if (!keys.some(isNew)) return null;
  return { open: new Set([...set, ...opening.filter(isNew)]), seen: new Set([...seen, ...keys]) };
}

/**
 * state once the list shows dayKeys (newest first): of the newest DAYS_OPEN_AT_FIRST, those it
 * hasn't shown before open, and so do their months if it hasn't shown those. state itself when
 * no day is new.
 */
export function withDaysShown(state: ListOpenState, dayKeys: readonly string[]): ListOpenState {
  const newest = dayKeys.slice(0, DAYS_OPEN_AT_FIRST);
  const months = withNewOpen(state.months, state.seenMonths, [...new Set(dayKeys.map(monthKeyOf))], newest.map(monthKeyOf));
  const days = withNewOpen(state.days, state.seenDays, dayKeys, newest);
  if (!months && !days) return state;
  return {
    months: months?.open ?? state.months, seenMonths: months?.seen ?? state.seenMonths,
    days: days?.open ?? state.days, seenDays: days?.seen ?? state.seenDays,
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
  if (state.days.has(dayKey) === open) return state;
  return { ...state, days: withKey(state.days, dayKey, open) };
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
  return filtered || state.days.has(dayKey);
}
