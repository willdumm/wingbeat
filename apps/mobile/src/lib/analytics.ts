/**
 * What Settings → Analytics' screens read (the accounting, the heatmaps): the active
 * trackers' completed flights, filtered by the Flights tab's filter (the web's
 * flightStore.getCompleted(activeTrackerIds), filtered by the filter its dashboard and
 * analytics pages share), and the regions.
 */
import { useMemo } from 'react';
import type { AccountingFlight } from '@wingbeat/core/accounting';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getRegions } from '@wingbeat/core/api/regions';
import { isFilterSet, matchesFlight } from '@wingbeat/core/filters';
import type { Regions } from '@wingbeat/core/regions';
import { useAppliedFilter } from './flight-filter-context';
import type { Flight } from './flights';
import { useFlightsTab } from './use-flights-tab';
import { useNow } from './use-now';

export type CompletedFlight = Flight & AccountingFlight;

/** For useLoaded. The schema leaves the coordinates unchecked; the web's page reads them as polygons too. */
export const loadAnalyticsRegions = async (client: ApiClient) => ({ regions: (await getRegions(client)) as Regions });

/** tz and flights are null until the Flights tab's data is ready; filtered says whether the filter hides any. */
export function useAnalyticsFlights(): { tz: string | null; flights: CompletedFlight[] | null; filtered: boolean } {
  const tab = useFlightsTab();
  const now = useNow(60_000);
  const tz = tab.ready ? tab.tz : null;
  const applied = useAppliedFilter(tz, now);
  const all = tab.ready ? tab.completedFlights() : null;
  // A completed flight has an end time; the check narrows the type.
  const flights = useMemo(
    () => (tz && all ? all.filter((f): f is CompletedFlight => f.end_time != null && matchesFlight(tz, f, applied)) : null),
    [tz, all, applied],
  );
  return { tz, flights, filtered: isFilterSet(applied) };
}
