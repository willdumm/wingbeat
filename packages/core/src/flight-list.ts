/**
 * Which operator days the flight list shows open (the dashboard's sidebar,
 * src/dashboard/scripts/flight-list.ts, and the app's Flights tab): the newest
 * DAYS_OPEN_AT_FIRST the first time the list shows them, then whichever the user opens or
 * closes; every day while the filter is set (filters' isFilterSet). Days are keyed by their
 * date, YYYY-MM-DD in the operator's timezone.
 */

/** How many of the newest days open by themselves when the list first shows them. */
export const DAYS_OPEN_AT_FIRST = 2;

export interface OpenDays {
  open: ReadonlySet<string>;
  /** Every day the list has shown, so a day opens by itself only once. */
  seen: ReadonlySet<string>;
}

/** Before the list has shown any day (and after the flights are reloaded from scratch). */
export const NO_OPEN_DAYS: OpenDays = { open: new Set(), seen: new Set() };

/**
 * state once the list shows dayKeys (newest first): of those it hasn't shown before, the
 * newest DAYS_OPEN_AT_FIRST open. state itself when none is new.
 */
export function withDaysShown(state: OpenDays, dayKeys: readonly string[]): OpenDays {
  const isNew = (key: string) => !state.seen.has(key);
  if (!dayKeys.some(isNew)) return state;
  return {
    open: new Set([...state.open, ...dayKeys.slice(0, DAYS_OPEN_AT_FIRST).filter(isNew)]),
    seen: new Set([...state.seen, ...dayKeys]),
  };
}

/** state with dayKey opened (open) or closed; state itself when it already is. */
export function withDayOpen(state: OpenDays, dayKey: string, open: boolean): OpenDays {
  if (state.open.has(dayKey) === open) return state;
  const next = new Set(state.open);
  if (open) next.add(dayKey); else next.delete(dayKey);
  return { open: next, seen: state.seen };
}

/** Whether the list shows dayKey open. While filtered, every day is. */
export function isDayOpen(state: OpenDays, dayKey: string, filtered: boolean): boolean {
  return filtered || state.open.has(dayKey);
}
