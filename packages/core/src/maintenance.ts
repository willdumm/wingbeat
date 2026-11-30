/**
 * Maintenance compliance: flight hours, the estimated Hobbs and tach readings (the last
 * recorded reading plus the aircraft's flight hours since, times its correction factor),
 * calendar due dates in the operator's timezone, and each schedule item's status; and the
 * aircraft page's meter forms: a reading and a correction factor as typed, the body that
 * records a reading, and the correction factor a new reading proposes; and the schedule
 * item form: its fields as typed, why they can't be saved, and the item and body they save.
 *
 * Takes the operator's timezone (`tz`) and the clock (`now`, Unix seconds) as parameters.
 */
import { tzAddMonths, tzDayEndUnix, tzDaysInMonth, tzLocalToEpoch, tzShortMonthLabel, unixToTzDateStr } from './time';
import type { AircraftUpdateRequest } from './api/aircraft-requests';
import type { TokenName } from './tokens';

/** A maintenance schedule item (aircraft.maintenance_schedule). */
export interface MaintenanceItem {
  id: string;
  name: string;
  schedule_type: 'hobbs' | 'tach' | 'calendar';
  interval_hours?: number | null;
  last_done_value?: number | null;
  interval_months?: number | null;
  last_done_at?: number | null;
}

export type MaintenanceStatusKind = 'ok' | 'due_soon' | 'overdue' | 'timer_not_recorded';

export interface MaintenanceStatus {
  status: MaintenanceStatusKind;
  due_label: string;
  /** Meter items: hours left (negative when overdue). */
  remaining_hours?: number;
  /** Calendar items: days left (negative when overdue). */
  remaining_days?: number;
}

/** A meter item is due soon within this share of its interval. */
export const METER_DUE_SOON_SHARE = 0.1;
/** A calendar item is due soon within this many days. */
export const CALENDAR_DUE_SOON_DAYS = 30;

interface HoursFlight {
  start_time: number;
  end_time?: number | null;
  points?: { t: number }[];
}

type FlightWithTail = HoursFlight & { aircraft_tail?: string | null };

/** A flight's hours: to its end, or for one in progress, to its newest point. */
export function flightHours(f: HoursFlight): number {
  const pts = f.points;
  const endTime = (f.end_time !== null && f.end_time !== undefined)
    ? f.end_time
    : (pts && pts.length > 0 ? Math.max(...pts.map(p => p.t)) : f.start_time);
  return (endTime - f.start_time) / 3600;
}

/**
 * The estimated current reading of a meter: the recorded reading plus the tail's flight
 * hours since it was taken, times the correction factor (1 when unset). Null when no
 * reading is recorded.
 */
export function estimatedMeter(
  recordedValue: number | null | undefined,
  recordedAt: number | null | undefined,
  correctionFactor: number | null | undefined,
  tail: string,
  flights: FlightWithTail[],
): number | null {
  if (recordedValue === null || recordedValue === undefined ||
      recordedAt === null || recordedAt === undefined) return null;
  const cf = (correctionFactor !== null && correctionFactor !== undefined) ? correctionFactor : 1.0;
  return recordedValue + cf * flightHoursSince(tail, recordedAt, flights);
}

/** The tail's flight hours in the flights that started at or after since. */
export function flightHoursSince(tail: string, since: number, flights: FlightWithTail[]): number {
  return flights
    .filter(f => f.aircraft_tail === tail && f.start_time >= since)
    .reduce((s, f) => s + flightHours(f), 0);
}

// ── The aircraft page's meter forms ──

export type Meter = Exclude<MaintenanceItem['schedule_type'], 'calendar'>;

/** A route param or form value that names a meter. */
export const isMeter = (v: unknown): v is Meter => v === 'hobbs' || v === 'tach';

/** A meter's name. */
export const METER_NAMES: Readonly<Record<Meter, string>> = { hobbs: 'Hobbs', tach: 'Tach' };

/** What a schedule item or alert says when its meter has no reading. */
export const meterNotRecorded = (meter: Meter): string => METER_NAMES[meter] + ' not recorded';

/** Meter hours as shown: to a tenth, in hours. */
export const meterHours = (hours: number): string => hours.toFixed(1) + ' hr';

/** A meter's estimate now, as shown (N/A when there's none). */
export const meterEstimateText = (estimate: number | null): string => (estimate !== null ? '~' + meterHours(estimate) : 'N/A');

/** A correction factor's range, as the aircraft page takes one. */
export const CORRECTION_FACTOR_MIN = 0.1;
export const CORRECTION_FACTOR_MAX = 3.0;
/** Why a typed correction factor was turned down. */
export const CORRECTION_FACTOR_RANGE = `Enter a value between ${CORRECTION_FACTOR_MIN.toFixed(1)} and ${CORRECTION_FACTOR_MAX.toFixed(1)}`;
/** A new reading proposes a correction factor after at least this many flight hours since the last. */
export const CORRECTION_PROPOSAL_MIN_HOURS = 2.0;
/** A proposed factor outside this range is flagged as unusual. */
export const CORRECTION_USUAL_MIN = 0.5;
export const CORRECTION_USUAL_MAX = 1.5;

/** A meter reading as typed (hours, read as parseFloat does), or null when it isn't a finite number of 0 or more. */
export function meterReadingInput(input: string): number | null {
  const v = parseFloat(input);
  return !isFinite(v) || v < 0 ? null : v;
}

/** A correction factor as typed, or null when it isn't a number in its range. */
export function correctionFactorInput(input: string): number | null {
  const v = parseFloat(input);
  return isNaN(v) || v < CORRECTION_FACTOR_MIN || v > CORRECTION_FACTOR_MAX ? null : v;
}

/** The PUT body that sets a meter's correction factor. */
export function correctionFactorRequest(meter: Meter, correction: number): AircraftUpdateRequest {
  return meter === 'hobbs' ? { hobbs_correction: correction } : { tach_correction: correction };
}

/** The PUT body that records a meter's reading, taken at recordedAt, and with it a new correction factor if one is given. */
export function meterReadingRequest(meter: Meter, value: number, recordedAt: number, correction?: number): AircraftUpdateRequest {
  const body: AircraftUpdateRequest = meter === 'hobbs'
    ? { hobbs_time: value, hobbs_recorded_at: recordedAt }
    : { tach_time: value, tach_recorded_at: recordedAt };
  return correction === undefined ? body : { ...body, ...correctionFactorRequest(meter, correction) };
}

/** The correction factor a new reading proposes, from the hours flown since the last one. */
export interface CorrectionProposal {
  factor: number;
  flightHours: number;
  /** Outside 0.5–1.5. */
  unusual: boolean;
}

/**
 * What a new reading of a meter proposes: the meter's change since the recorded reading over
 * the tail's flight hours since it, once those are at least 2. Null before that, when no
 * reading is recorded, or when the factor is outside what can be set (0.1–3.0: a reading
 * below the last, after a meter swap, say).
 */
export function correctionProposal(
  recordedValue: number | null | undefined,
  recordedAt: number | null | undefined,
  newValue: number,
  tail: string,
  flights: FlightWithTail[],
): CorrectionProposal | null {
  if (recordedValue === null || recordedValue === undefined ||
      recordedAt === null || recordedAt === undefined) return null;
  const hours = flightHoursSince(tail, recordedAt, flights);
  if (hours < CORRECTION_PROPOSAL_MIN_HOURS) return null;
  const factor = (newValue - recordedValue) / hours;
  if (factor < CORRECTION_FACTOR_MIN || factor > CORRECTION_FACTOR_MAX) return null;
  return { factor, flightHours: hours, unusual: factor < CORRECTION_USUAL_MIN || factor > CORRECTION_USUAL_MAX };
}

/** What a correction proposal asks, given the meter's current factor. */
export const correctionProposalText = (meter: Meter, proposal: CorrectionProposal, current: number): string =>
  `Based on your meter readings over the past ${proposal.flightHours.toFixed(1)} flight hours, the estimated correction ` +
  `factor for ${METER_NAMES[meter].toLowerCase()} is ${proposal.factor.toFixed(3)} (currently ${current.toFixed(3)}). ` +
  'Update the correction factor?';

/**
 * A calendar item's due date: the end (23:59:59, operator time) of the last day of the
 * month intervalMonths after the operator month it was last done in. Returns the epoch and
 * that month.
 */
export function calendarDueDate(tz: string, lastDoneAt: number, intervalMonths: number): { at: number; year: number; month: number } {
  const [y, m] = unixToTzDateStr(tz, lastDoneAt).split('-').map(Number);
  const [year, month] = tzAddMonths(y, m, intervalMonths);
  return { at: tzDayEndUnix(tz, year, month, tzDaysInMonth(year, month)), year, month };
}

/** A schedule item's status, from the estimated meters (null when not recorded) or the calendar. */
export function maintenanceStatus(tz: string, now: number, item: MaintenanceItem,
                                  estHobbs: number | null, estTach: number | null): MaintenanceStatus {
  if (item.schedule_type === 'hobbs' || item.schedule_type === 'tach') {
    const est = item.schedule_type === 'hobbs' ? estHobbs : estTach;
    if (est === null) {
      return { status: 'timer_not_recorded', due_label: meterNotRecorded(item.schedule_type) };
    }
    // An item saved without an interval reads NaN ("Due in NaN hr", status ok), as it always has.
    const interval = item.interval_hours as number;
    const due = (item.last_done_value || 0) + interval;
    const rem = due - est;
    const threshold = interval * METER_DUE_SOON_SHARE;
    const status = rem < 0 ? 'overdue' : rem <= threshold ? 'due_soon' : 'ok';
    const label = rem < 0
      ? 'Overdue ' + meterHours(Math.abs(rem))
      : 'Due in ' + meterHours(rem);
    return { status, remaining_hours: rem, due_label: label };
  }
  if (item.last_done_at == null) {
    return { status: 'timer_not_recorded', due_label: 'Last service date not set' };
  }
  const due = calendarDueDate(tz, item.last_done_at, item.interval_months as number);
  const remDays = (due.at - now) / 86400;
  const status = remDays < 0 ? 'overdue' : remDays <= CALENDAR_DUE_SOON_DAYS ? 'due_soon' : 'ok';
  const label = remDays < 0
    ? 'Overdue ' + Math.round(Math.abs(remDays)) + ' days'
    : 'Due ' + tzShortMonthLabel(due.year, due.month);
  return { status, remaining_days: remDays, due_label: label };
}

/** The colour token of a status's dot. */
export const maintenanceStatusTone = (status: MaintenanceStatusKind): TokenName =>
  status === 'ok' ? 'success-fg' : status === 'due_soon' ? 'warning-fg' : status === 'overdue' ? 'danger-fg' : 'text-muted';

/** A schedule item's kinds, as the add form offers them, and the badge on its row. */
export const MAINTENANCE_SCHEDULE_TYPES: { value: MaintenanceItem['schedule_type']; label: string; badge: string }[] = [
  { value: 'hobbs', label: METER_NAMES.hobbs, badge: 'HOBBS' },
  { value: 'tach', label: METER_NAMES.tach, badge: 'TACH' },
  { value: 'calendar', label: 'Calendar', badge: 'CAL' },
];

/** The badge on an item's row (an unknown kind's own name). */
export function maintenanceBadge(type: string): string {
  return MAINTENANCE_SCHEDULE_TYPES.find((t) => t.value === type)?.badge ?? type;
}

/**
 * A schedule item's form, as typed: the interval in hours (a meter item) or months (a
 * calendar one), and when it was last done: the meter reading then, or the operator day
 * (YYYY-MM-DD). The last two can be blank.
 */
export interface MaintenanceItemFields {
  name: string;
  schedule_type: MaintenanceItem['schedule_type'];
  interval: string;
  last_done: string;
}

/** Whether an item's kind is counted in meter hours (Hobbs or tach) rather than months. */
export const isMeterItem = (type: MaintenanceItem['schedule_type']): boolean => type !== 'calendar';

/** The form's fields for an item (a new Hobbs item's when there's none). */
export function maintenanceItemFields(tz: string, item?: MaintenanceItem): MaintenanceItemFields {
  if (!item) return { name: '', schedule_type: 'hobbs', interval: '', last_done: '' };
  const text = (v: number | null | undefined) => (v == null ? '' : String(v));
  return isMeterItem(item.schedule_type)
    ? { name: item.name, schedule_type: item.schedule_type, interval: text(item.interval_hours), last_done: text(item.last_done_value) }
    : {
      name: item.name, schedule_type: item.schedule_type, interval: text(item.interval_months),
      last_done: item.last_done_at ? unixToTzDateStr(tz, item.last_done_at) : '',
    };
}

/** Why the form can't be saved, or null. */
export function maintenanceItemProblem(f: MaintenanceItemFields): string | null {
  if (!f.name.trim()) return 'Enter a name for the maintenance item.';
  if (isMeterItem(f.schedule_type)) {
    const hours = parseFloat(f.interval);
    if (!(hours > 0)) return 'Enter a valid interval in hours.';
    if (f.last_done.trim() && !(parseFloat(f.last_done) >= 0)) return 'Enter the meter reading at the last service as a number, or leave it blank.';
    return null;
  }
  return /^\s*\d+\s*$/.test(f.interval) && parseInt(f.interval, 10) >= 1 ? null : 'Enter a valid interval in months.';
}

/** A new item's id. */
export function maintenanceItemId(): string {
  const uuid = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.();
  return uuid ?? Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

/** The item the form saves (one maintenanceItemProblem passes): base's other fields, with the form's. */
export function maintenanceItem(tz: string, f: MaintenanceItemFields, base: Pick<MaintenanceItem, 'id'> & Partial<MaintenanceItem>): MaintenanceItem {
  const item: MaintenanceItem = { ...base, name: f.name.trim(), schedule_type: f.schedule_type };
  const lastDone = f.last_done.trim();
  if (isMeterItem(f.schedule_type)) {
    item.interval_hours = parseFloat(f.interval);
    item.last_done_value = lastDone ? parseFloat(lastDone) : undefined;
  } else {
    item.interval_months = parseInt(f.interval, 10);
    item.last_done_at = lastDone ? tzLocalToEpoch(tz, lastDone) : undefined;
  }
  return item;
}

/** The PUT body that stores the schedule. */
const scheduleRequest = (items: MaintenanceItem[]): AircraftUpdateRequest => ({ maintenance_schedule: items.map((it) => ({ ...it })) });

/** The PUT body that saves an item: in its place in the schedule, or added at the end. */
export function maintenanceItemRequest(schedule: MaintenanceItem[] | null, item: MaintenanceItem): AircraftUpdateRequest {
  const items = schedule ?? [];
  return scheduleRequest(items.some((it) => it.id === item.id)
    ? items.map((it) => (it.id === item.id ? item : it))
    : [...items, item]);
}

/** The PUT body that deletes an item. */
export function maintenanceItemDeleteRequest(schedule: MaintenanceItem[] | null, id: string): AircraftUpdateRequest {
  return scheduleRequest((schedule ?? []).filter((it) => it.id !== id));
}

/** The question before deleting an item. */
export const maintenanceItemDeleteQuestion = (item: Pick<MaintenanceItem, 'name'>): string => 'Delete “' + item.name + '”?';
