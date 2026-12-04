/** Settings > Aircraft: an aircraft's name and its add form (its label is format.ts's, its meters maintenance.ts's). */
import type { AircraftCreateRequest } from '../api/aircraft-requests';
import { BEACON_ID_MAX } from '../api/presence-requests';

/** An aircraft's name as the add form and its page send it: trimmed, where a blank one is null (no name). */
export const aircraftNameInput = (input: string): string | null => input.trim() || null;

/** The add form's POST body: the tail trimmed and upper-cased, or null for a blank tail (nothing to send). */
export function aircraftAddRequest(tail: string, name: string): Required<AircraftCreateRequest> | null {
  const tail_number = tail.trim().toUpperCase();
  return tail_number ? { tail_number, name: aircraftNameInput(name) } : null;
}

/**
 * An aircraft's beacon minor as its page sends it (passive matching; docs/mobile-app-plan.md,
 * Decision 5): a blank field is null (no beacon), a whole number from 0 to 65535 is the
 * minor, and anything else is the message to show.
 */
export function beaconMinorInput(input: string): { minor: number | null } | { error: string } {
  const s = input.trim();
  if (!s) return { minor: null };
  const n = Number(s);
  if (!/^\d+$/.test(s) || n > BEACON_ID_MAX) return { error: `The beacon minor is a whole number from 0 to ${BEACON_ID_MAX}.` };
  return { minor: n };
}
