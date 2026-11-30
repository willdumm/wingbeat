/**
 * An aircraft's changes, as Settings → Aircraft's rows, an aircraft's page, its meter
 * reading form and its maintenance item form make them (the web's aircraft info panel: the
 * PUT with only the fields that change). The app's aircraft are bootstrap's, so it's
 * reloaded after each.
 */
import { updateAircraft, type Aircraft, type AircraftUpdateRequest } from '@wingbeat/core/api/aircraft';
import type { Meter } from '@wingbeat/core/maintenance';
import { useAccounts } from './accounts-context';
import { useBootstrap } from './bootstrap-context';
import type { RunAction } from './use-busy';

export const METER_NAMES: Record<Meter, string> = { hobbs: 'Hobbs', tach: 'Tach' };

export function useAircraftActions(run: RunAction) {
  const { client } = useAccounts();
  const { reload } = useBootstrap();

  /** The change, without `run`'s busy state and failure Alert: for an action already under `run`. */
  const update = async (aircraft: Aircraft, body: AircraftUpdateRequest) => {
    if (!client) throw new Error('Not signed in to this server.');
    await updateAircraft(client, aircraft.tail_number, body);
    await reload();
  };
  const save = (aircraft: Aircraft, failure: string, body: AircraftUpdateRequest) => run(failure, () => update(aircraft, body));
  const setShown = (aircraft: Aircraft, shown: boolean) =>
    save(aircraft, shown ? 'Couldn’t show the aircraft' : 'Couldn’t hide the aircraft', { active: shown });

  return { update, save, setShown };
}
