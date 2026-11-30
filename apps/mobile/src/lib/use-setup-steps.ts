/**
 * The Get Started checklist's steps (core's setupSteps), for an admin: the settings and lists
 * it counts, loaded when the page opens and again each time it's shown (so a step done on the
 * page it opened is ticked on the way back); the trackers, aircraft and pilots are the
 * bootstrap's. As on the web, a read that fails counts as nothing there.
 */
import { useEffect, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getNamedPoints } from '@wingbeat/core/api/named-points';
import { getRegions } from '@wingbeat/core/api/regions';
import { getSettings } from '@wingbeat/core/api/settings';
import { getInvites, getUsers } from '@wingbeat/core/api/users';
import { getWebhooks } from '@wingbeat/core/api/webhooks';
import { setupDismissed, setupSteps, type SetupData, type SetupStep } from '@wingbeat/core/settings';
import { useBootstrap } from './bootstrap-context';
import { useLoaded } from './use-loaded';

type SetupReads = Omit<SetupData, 'trackers' | 'aircraft' | 'pilots'>;

const orNull = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

const NOTHING_COUNTED = { places: 0, users: 0, invites: 0, webhooks: 0 };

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
  return {
    settings,
    places: (regions?.features.length ?? 0) + (namedPoints?.features.length ?? 0),
    users: users?.users.length ?? 0,
    invites: invites?.invites.length ?? 0,
    webhooks: webhooks?.webhooks.length ?? 0,
  };
}

const loadSetupReads = (client: ApiClient) => readSetup(client, false);
const loadSetupReadsUnlessHidden = (client: ApiClient) => readSetup(client, true);

/**
 * The steps, or null while there are none to show: not an admin, not loaded yet, or (unless
 * `force`, as on the checklist's own page) done or hidden.
 */
export function useSetupSteps(force: boolean): SetupStep[] | null {
  const { bootstrap } = useBootstrap();
  const admin = bootstrap?.me.role === 'admin';
  const reads = useLoaded(admin ? (force ? loadSetupReads : loadSetupReadsUnlessHidden) : null);

  const focused = useIsFocused();
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && !wasFocused.current) reads.reload();
    wasFocused.current = focused;
  }, [focused]);

  if (!admin || !reads.data) return null;
  return setupSteps({
    ...reads.data,
    trackers: bootstrap.trackers,
    aircraft: bootstrap.aircraft.length,
    pilots: bootstrap.pilots.length,
  }, force);
}
