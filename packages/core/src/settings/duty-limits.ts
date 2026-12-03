/** Settings > Duty limits: the operator's §135.267 method, by date, and its form. */
import {
  dutyDatedRemoveQuestion, dutyDatedReplaceQuestion, dutyMethodOn, type DutyMethod, type DutyMethodEntry,
} from '../duty';
import { unixToTzDateStr } from '../time';
import type { DutyMethodRequest } from '../api/duty-requests';

/** The methods, as the method form offers them and the list names them. */
export const DUTY_METHOD_CHOICES: { value: DutyMethod; label: string }[] = [
  { value: 'b', label: '(b) Flight time in any 24 hours' },
  { value: 'c', label: '(c) Regularly assigned duty period' },
];

/** A method's name (an unknown one as itself). */
export const dutyMethodName = (method: string): string => DUTY_METHOD_CHOICES.find((c) => c.value === method)?.label ?? method;

/** What the method list is for. */
export const DUTY_LIMITS_ABOUT = 'Which method the pilot duty log checks. A change applies from its date on: past months ' +
  'keep the method that was in force then. To correct a mistake, edit the entry.';

/** The method form's fields: a method and the YYYY-MM-DD it applies from. */
export interface DutyMethodFields { method: DutyMethod; from: string }

/** The method form filled for editing (an entry), or for a new entry from today with today's method. */
export function dutyMethodFields(tz: string, now: number, methods: DutyMethodEntry[], editing: DutyMethodEntry | null): DutyMethodFields {
  if (editing) return { method: editing.method, from: editing.effective_date };
  const today = unixToTzDateStr(tz, now);
  return { method: dutyMethodOn(methods, today), from: today };
}

/**
 * The method form's PUT body, sent as of the list's history id (baseHistoryId), editing's
 * date as replaces (a new date moves it); or why it can't be sent.
 */
export function dutyMethodRequest(f: DutyMethodFields, editing: DutyMethodEntry | null, baseHistoryId: number): DutyMethodRequest | string {
  if (!f.from) return 'Enter the date it applies from.';
  const body: DutyMethodRequest = { effective_date: f.from, method: f.method, base_history_id: baseHistoryId };
  if (editing) body.replaces = editing.effective_date;
  return body;
}

/** The question before a save that replaces another entry with that date, or null. */
export const dutyMethodReplaceQuestion = (methods: DutyMethodEntry[], editing: DutyMethodEntry | null, from: string): string | null =>
  dutyDatedReplaceQuestion(methods, editing, from, (e) => dutyMethodName(e.method));

/** The question before removing an entry; entries newest first (dutyDatedNewestFirst). */
export const dutyMethodRemoveQuestion = (entries: DutyMethodEntry[], entry: DutyMethodEntry): string =>
  dutyDatedRemoveQuestion('duty method', entries, entry, (e) => dutyMethodName(e.method));
