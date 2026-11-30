/**
 * Flight-hour accounting by region: each flight's hours split between the regions it flew
 * to (home bases take none), stops per region, and both per operator month; and the
 * analytics page's accounting tables: the overall totals, the months, and a total's
 * region rows.
 *
 * Takes the operator's timezone (`tz`) and the regions (see regions.ts) as parameters.
 */
import { findHomeBase, findRegion, homeBaseNames } from './regions';
import type { Regions } from './regions';
import { tzLongMonthLabel, unixToTzMonthKey } from './time';

/** What accounting reads of a flight. A manual flight's endpoint may have no coordinates. */
export interface AccountingFlight {
  start_time: number;
  end_time: number;
  start_lat: number | null;
  start_lon: number | null;
  end_lat: number | null;
  end_lon: number | null;
}

/** A point with the flight hours attributed to it. */
export interface WeightedEndpoint {
  lat: number | null;
  lon: number | null;
  weight: number;
}

/** Hours or stops per region display name. */
export type RegionTotals = Record<string, number>;

/**
 * The flight's hours, split between its endpoints. Endpoints at a home base (a "… (Base)"
 * region, see findHomeBase) don't take hours: a flight's time goes to the region(s) it
 * flew to, not the base it left from.
 */
export function computeWeightedEndpoints(regions: Regions, flight: AccountingFlight): WeightedEndpoint[] {
  const hours = (flight.end_time - flight.start_time) / 3600;
  const startNear = findHomeBase(regions, flight.start_lat, flight.start_lon) !== null;
  const endNear   = findHomeBase(regions, flight.end_lat,   flight.end_lon) !== null;
  if (startNear && endNear) return [];
  if (startNear)  return [{ lat: flight.end_lat,   lon: flight.end_lon,   weight: hours }];
  if (endNear)    return [{ lat: flight.start_lat, lon: flight.start_lon, weight: hours }];
  return [
    { lat: flight.start_lat, lon: flight.start_lon, weight: hours / 2 },
    { lat: flight.end_lat,   lon: flight.end_lon,   weight: hours / 2 },
  ];
}

export function computeRegionHours(regions: Regions, flights: AccountingFlight[]): RegionTotals {
  const totals: RegionTotals = {};
  for (const flight of flights) {
    for (const ep of computeWeightedEndpoints(regions, flight)) {
      const region = findRegion(regions, ep.lat, ep.lon);
      totals[region] = (totals[region] || 0) + ep.weight;
    }
  }
  return totals;
}

/** Each region's stops: the flights that ended in it. */
export function computeRegionStops(regions: Regions, flights: AccountingFlight[]): RegionTotals {
  const counts: RegionTotals = {};
  for (const f of flights) {
    const er = findRegion(regions, f.end_lat, f.end_lon);
    counts[er] = (counts[er] || 0) + 1;
  }
  return counts;
}

/** Region hours and stops per operator month ("YYYY-MM", by start time), in first-seen order. */
export function computeMonthlyAccounting(
  tz: string, regions: Regions, flights: AccountingFlight[],
): Map<string, { hours: RegionTotals; stops: RegionTotals }> {
  const byMonth = new Map<string, AccountingFlight[]>();
  for (const flight of flights) {
    const key = unixToTzMonthKey(tz, flight.start_time);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key)!.push(flight);
  }
  const result = new Map<string, { hours: RegionTotals; stops: RegionTotals }>();
  for (const [key, mFlights] of byMonth) {
    result.set(key, {
      hours: computeRegionHours(regions, mFlights),
      stops: computeRegionStops(regions, mFlights),
    });
  }
  return result;
}

/** Hours as the accounting tables show them: one decimal under 10. */
export const accountingHoursLabel = (h: number): string => (h < 10 ? h.toFixed(1) + ' h' : Math.round(h) + ' h');

/** A month key ("YYYY-MM") as the tables show it ("October 2026"). */
export function accountingMonthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return tzLongMonthLabel(y, m);
}

const sumValues = (t: RegionTotals): number => Object.values(t).reduce((a, b) => a + b, 0);

/** Region hours and stops, with their sums. */
export interface AccountingTotals {
  hours: RegionTotals;
  stops: RegionTotals;
  totalHours: number;
  totalStops: number;
}

const toAccountingTotals = (hours: RegionTotals, stops: RegionTotals): AccountingTotals =>
  ({ hours, stops, totalHours: sumValues(hours), totalStops: sumValues(stops) });

/** A month's totals ("YYYY-MM"). */
export interface AccountingMonth extends AccountingTotals {
  key: string;
}

/**
 * A region's row in a total: its hours and share of them (null for a home base, which takes
 * none), and its stops and share of the stops away from the home bases (null for a home base,
 * or with no stops).
 */
export interface AccountingRegionRow {
  region: string;
  hours: number | null;
  hoursPct: number | null;
  stops: number;
  stopsPct: number | null;
}

/** A total's region rows: the home bases with stops first, then the regions with hours, most first. */
export function accountingRegionRows(regions: Regions, t: AccountingTotals): AccountingRegionRow[] {
  const rows: AccountingRegionRow[] = [];
  let homeStops = 0;
  for (const base of homeBaseNames(regions)) {
    const stops = t.stops[base] || 0;
    if (stops === 0) continue;
    homeStops += stops;
    rows.push({ region: base, hours: null, hoursPct: null, stops, stopsPct: null });
  }
  const awayStops = t.totalStops - homeStops;
  const sorted = Object.entries(t.hours).filter(([, h]) => h > 0).sort((a, b) => b[1] - a[1]);
  for (const [region, hours] of sorted) {
    const stops = t.stops[region] || 0;
    rows.push({
      region, hours,
      hoursPct: t.totalHours > 0 ? Math.round((hours / t.totalHours) * 100) : 0,
      stops,
      stopsPct: stops > 0 ? (awayStops > 0 ? Math.round((stops / awayStops) * 100) : 0) : null,
    });
  }
  return rows;
}

/** A flight that may still be in the air (no end time yet). */
export type AccountingFlightOrOpen = Omit<AccountingFlight, 'end_time'> & { end_time: number | null };

/**
 * The overall totals of the completed flights; null with none (the page says
 * ACCOUNTING_NO_COMPLETED). Every flight is a stop somewhere, so a total is never empty.
 */
export function accountingOverall(regions: Regions, flights: AccountingFlightOrOpen[]): AccountingTotals | null {
  const completed = flights.filter((f): f is AccountingFlight => f.end_time != null);
  if (completed.length === 0) return null;
  return toAccountingTotals(computeRegionHours(regions, completed), computeRegionStops(regions, completed));
}

/** The overall totals' empty text. */
export const ACCOUNTING_NO_COMPLETED = 'No completed flights';
/** The months table's empty text. */
export const ACCOUNTING_NO_FLIGHTS = 'No flights found';

/** Each month's totals, newest first; a month with flights has stops, so none is empty. */
export function accountingMonths(tz: string, regions: Regions, flights: AccountingFlight[]): AccountingMonth[] {
  return [...computeMonthlyAccounting(tz, regions, flights)]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([key, m]) => ({ key, ...toAccountingTotals(m.hours, m.stops) }));
}
