/**
 * The Get Started checklist's steps (core's setupSteps), for an admin: the settings and lists
 * it counts, loaded when the page opens and again each time it's shown (so a step done on the
 * page it opened is ticked on the way back); the trackers, aircraft and pilots are the
 * bootstrap's. As on the web, a read that fails counts as nothing there.
 */
import type { ApiClient } from '@wingbeat/core/api/client';
import { getNamedPoints } from '@wingbeat/core/api/named-points';
import { getRegions } from '@wingbeat/core/api/regions';
import { getSettings } from '@wingbeat/core/api/settings';
import { getInvites, getUsers } from '@wingbeat/core/api/users';
import { getWebhooks } from '@wingbeat/core/api/webhooks';
import { setupCounts, setupDismissed, setupSteps, type SetupData, type SetupStep } from '@wingbeat/core/settings/get-started';
import { isAdmin, useBootstrap } from './bootstrap-context';
import { useLoaded, useReloadOnFocus } from './use-loaded';

type SetupReads = Omit<SetupData, 'trackers' | 'aircraft' | 'pilots'>;

const orNull = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

const NOTHING_COUNTED = setupCounts({ regions: null, namedPoints: null, users: null, invites: null, webhooks: null });

/** With `skipWhenHidden` (Settings' row), the settings alone once it's hidden, since nothing else could show it. */
async function readSetup(client: ApiClient, skipWhenHidden: boolean): Promise<SetupReads> {
  const settingsRead = orNull(getSettings(client));
  if (skipWhenHidden) {
    const settings = await settingsRead;
    if (setupDismissed(settings)) return { settings, ...NOTHING_COUNTED };
  }
  const [settings, regions, namedPoints, users, invites, webhooks] = await Promise.all([
    settingsRead,
    orNull(getRegions(client)),
    orNull(getNamedPoints(client)),
    orNull(getUsers(client)),
    orNull(getInvites(client)),
    orNull(getWebhooks(client)),
  ]);
  return { settings, ...setupCounts({ regions, namedPoints, users, invites, webhooks }) };
}

const loadSetupReads = (client: ApiClient) => readSetup(client, false);
const loadSetupReadsUnlessHidden = (client: ApiClient) => readSetup(client, true);

/**
 * The steps, or null while there are none to show: not an admin, not loaded yet, or (unless
 * `force`, as on the checklist's own page) done or hidden.
 */
export function useSetupSteps(force: boolean): SetupStep[] | null {
  const { bootstrap } = useBootstrap();
  const admin = isAdmin(bootstrap);
  const reads = useLoaded(admin ? (force ? loadSetupReads : loadSetupReadsUnlessHidden) : null);

  useReloadOnFocus(reads);

  if (!admin || !bootstrap || !reads.data) return null;
  return setupSteps({
    ...reads.data,
    trackers: bootstrap.trackers,
    aircraft: bootstrap.aircraft.length,
    pilots: bootstrap.pilots.length,
  }, force);
}
