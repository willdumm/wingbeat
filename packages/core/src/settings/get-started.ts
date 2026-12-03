/** Settings > Get started: the first-run setup checklist. */

/** Above the checklist. */
export const SETUP_GUIDE_ABOUT = 'Set things up in this order: flights are tagged with a tracker’s aircraft and pilot as they arrive.';

export type SetupStepState = 'done' | 'todo' | 'optional';

/** A checklist step: the settings page that does its work, and whether to open its add form there. */
export interface SetupStep {
  title: string;
  desc: string;
  state: SetupStepState;
  page: 'general' | 'aircraft' | 'pilots' | 'trackers' | 'map-content' | 'users' | 'notifications';
  add: boolean;
}

/** What the checklist counts; a read that failed is null (nothing there). */
export interface SetupData {
  settings: Record<string, string> | null;
  trackers: { deleted?: number | boolean; assigned_aircraft: string | null; assigned_pilot: number | null }[];
  aircraft: number;
  pilots: number;
  places: number;
  users: number;
  invites: number;
  webhooks: number;
}

/** The lists the checklist counts, as fetched: null for one that couldn't be, which counts as nothing there. */
export interface SetupLists {
  regions: { features: unknown[] } | null;
  namedPoints: { features: unknown[] } | null;
  users: { users: unknown[] } | null;
  invites: { invites: unknown[] } | null;
  webhooks: { webhooks: unknown[] } | null;
}

/** SetupData's counts, from the lists. */
export const setupCounts = (l: SetupLists): Pick<SetupData, 'places' | 'users' | 'invites' | 'webhooks'> => ({
  places: (l.regions?.features.length ?? 0) + (l.namedPoints?.features.length ?? 0),
  users: l.users?.users.length ?? 0,
  invites: l.invites?.invites.length ?? 0,
  webhooks: l.webhooks?.webhooks.length ?? 0,
});

/** Whether the checklist is hidden (the setting the Hide button saves, and Show clears). */
export const setupDismissed = (settings: Record<string, string> | null): boolean => settings?.setup_dismissed === '1';

/** The PATCH /api/settings body that hides the checklist, or brings it back. */
export const setupDismissRequest = (dismissed: boolean): { setup_dismissed: string } => ({ setup_dismissed: dismissed ? '1' : '0' });

/**
 * The checklist's steps, or null when it isn't shown. Unprompted (`force` false) it shows only
 * while a required step is left (so established instances never see it) and it hasn't been
 * hidden; `force` (Show, and the checklist's own page) always lists every step.
 */
export function setupSteps(d: SetupData, force: boolean): SetupStep[] | null {
  if (!force && setupDismissed(d.settings)) return null;
  const s = d.settings;
  const trackers = d.trackers.filter((t) => !t.deleted);
  const basicsDone = !!s && s.app_name !== 'Wingbeat'
    && !(s.map_default_lat === '30' && s.map_default_lng === '0' && s.map_default_zoom === '2');
  const fleetDone = d.aircraft > 0 && d.pilots > 0;
  const trackersDone = trackers.length > 0 && trackers.every((t) =>
    (d.aircraft === 0 || t.assigned_aircraft) && (d.pilots === 0 || t.assigned_pilot != null));
  if (!force && basicsDone && fleetDone && trackersDone) return null;
  const optional = (done: boolean): SetupStepState => (done ? 'done' : 'optional');
  const required = (done: boolean): SetupStepState => (done ? 'done' : 'todo');
  return [
    { title: 'Organization basics', state: required(basicsDone), page: 'general', add: false,
      desc: 'Instance name, timezone, and the map view everyone starts from.' },
    { title: 'Aircraft and pilots', state: required(fleetDone), page: d.aircraft > 0 && d.pilots === 0 ? 'pilots' : 'aircraft',
      add: d.aircraft === 0 || d.pilots === 0,
      desc: 'Add them before trackers, so new flights are assigned automatically.' },
    { title: 'Trackers', state: required(trackersDone), page: 'trackers', add: trackers.length === 0,
      desc: 'Paste each device’s MapShare feed URL (and password, if set), assign its aircraft and pilot, and use Test feed to check it.' },
    { title: 'Regions and named points', state: optional(d.places > 0), page: 'map-content', add: false,
      desc: 'Import GeoJSON (draw it at geojson.io) or use the map editors. Named points label flight origins and destinations; a region named “… (Base)” is a home base.' },
    { title: 'Import history', state: 'optional', page: 'trackers', add: false,
      desc: 'New trackers start with the last two days. Use Import history on a tracker to bring in older flights.' },
    { title: 'Invite people', state: optional(d.users > 1 || d.invites > 0), page: 'users', add: true,
      desc: 'Create a sign-in link for each person, as a viewer or an admin.' },
    { title: 'Notifications', state: optional(d.webhooks > 0), page: 'notifications', add: false,
      desc: 'Takeoff, landing and signal-gap alerts by webhook or Pushover.' },
  ];
}
