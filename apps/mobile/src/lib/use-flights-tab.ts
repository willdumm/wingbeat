/**
 * What the Flights tab's screens read: the active trackers' effective flights from the
 * flight store (getAll(), as the dashboard lists them: removed flights left out; with them
 * too for Show Removed Flights), the operator's timezone and the bootstrap's roster.
 * findFlight also finds an inactive tracker's flight (a duty log's can be one). ready is false
 * until there's a signed-in account whose server answered the handshake with its settings.
 */
import { useMemo } from 'react';
import type { BootstrapResponse } from '@wingbeat/core/api/bootstrap';
import { activeTrackers } from '@wingbeat/core/live';
import { useAccounts } from './accounts-context';
import { isAdmin, useBootstrap } from './bootstrap-context';
import { useFlights } from './flights-context';
import type { Flight, Roster } from './flights';

type Ready = {
  ready: true;
  tz: string;
  bootstrap: BootstrapResponse;
  flights: Flight[];
  /**
   * flights without each tracker's newest while it's still airborne (the store's getCompleted),
   * worked out when first asked for, once per change of the store: only analytics, and the
   * flight list while selecting, ask.
   */
  completedFlights: () => Flight[];
  /** flights with the removed ones too, in start-time order. */
  flightsWithRemoved: Flight[];
  /**
   * The flight with this id: among flights, else among every tracker's; null if removed,
   * unless includeRemoved.
   */
  findFlight: (id: number, opts?: { includeRemoved?: boolean }) => Flight | null;
  /** Every tracker's flights, inactive ones' too. */
  allFlights: (opts?: { includeRemoved?: boolean }) => Flight[];
  roster: Roster;
  isAdmin: boolean;
};

export function useFlightsTab(): Ready | { ready: false } {
  const { loaded, active } = useAccounts();
  const { bootstrap, handshake } = useBootstrap();
  const { store, generation } = useFlights();
  const trackerIds = useMemo(
    () => activeTrackers(bootstrap?.trackers ?? []).map((t) => t.id),
    [bootstrap],
  );
  const flightsWithRemoved = useMemo(
    () => (store ? store.getAll(trackerIds, { includeRemoved: true }) as Flight[] : []),
    [store, trackerIds.join(','), generation],
  );
  const flights = useMemo(() => flightsWithRemoved.filter((f) => !f.edit?.excluded), [flightsWithRemoved]);
  const completedFlights = useMemo(() => {
    let completed: Flight[] | null = null;
    return () => (completed ??= store ? store.getCompleted(trackerIds) as Flight[] : []);
  }, [store, trackerIds.join(','), generation]);
  if (!loaded || !active || active.signedOut || handshake === 'server-too-old' || !bootstrap?.instance || !store) {
    return { ready: false };
  }
  const allFlights = ({ includeRemoved = false } = {}) => store.getAll(undefined, { includeRemoved }) as Flight[];
  return {
    ready: true,
    tz: bootstrap.instance.timezone,
    bootstrap,
    flights,
    completedFlights,
    flightsWithRemoved,
    findFlight: (id, { includeRemoved = false } = {}) => (includeRemoved ? flightsWithRemoved : flights).find((f) => f.id === id)
      ?? allFlights({ includeRemoved }).find((f) => f.id === id) ?? null,
    allFlights,
    roster: { hasAircraft: bootstrap.aircraft.length > 0, hasPilots: bootstrap.pilots.length > 0 },
    isAdmin: isAdmin(bootstrap),
  };
}
