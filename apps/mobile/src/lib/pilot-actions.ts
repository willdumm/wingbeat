/**
 * Hiding or showing a pilot, as Settings → Pilots' rows and a pilot's page both offer it. The
 * app's pilots are bootstrap's, so it's reloaded after the change.
 */
import { updatePilot, type Pilot } from '@wingbeat/core/api/pilots';
import { useAccounts } from './accounts-context';
import { useBootstrap } from './bootstrap-context';
import type { RunAction } from './use-busy';

export function usePilotActions(run: RunAction) {
  const { client } = useAccounts();
  const { reload } = useBootstrap();

  const setShown = (pilot: Pilot, shown: boolean) => run(shown ? 'Couldn’t show the pilot' : 'Couldn’t hide the pilot', async () => {
    if (!client) return;
    await updatePilot(client, pilot.id, { active: shown });
    await reload();
  });

  return { setShown };
}
