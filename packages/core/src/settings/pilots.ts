/** Settings > Pilots: a pilot's row and the name adding or renaming one sends. */
import { dutyDefaultOn, type DefaultDuty } from '../duty';
import { unixToTzDateStr } from '../time';
import type { PilotCreateRequest } from '../api/pilots-requests';

/** Under a pilot's name: the default duty in force today; its dated list is edited from the duty log. */
export function pilotDetail(tz: string, now: number, pilot: { default_duties: DefaultDuty[] }): string {
  const def = dutyDefaultOn(pilot.default_duties, unixToTzDateStr(tz, now));
  return def ? 'Default duty ' + def.duty_start + '–' + def.duty_end : '';
}

/** A pilot's name as adding or renaming one sends it, trimmed, or null for a blank field (nothing to send). */
export function pilotNameRequest(input: string): Required<PilotCreateRequest> | null {
  const name = input.trim();
  return name ? { name } : null;
}
