/**
 * The fleet's beacon identity as typed in settings and checked by the server: in its own
 * dependency-free module so the settings forms (and the browser bundle) don't pull in the
 * presence request schemas' zod (api/presence-requests.ts re-exports these).
 */

/** An iBeacon major or minor is 16 bits. */
export const BEACON_ID_MAX = 65535;

/** A beacon major or minor as typed: a whole number from 0 to 65535, else null. */
export function parseBeaconId(input: string): number | null {
  const s = input.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n <= BEACON_ID_MAX ? n : null;
}

/** The fleet UUID's form (the beacon_uuid setting), any case. */
export const BEACON_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
