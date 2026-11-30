/** Settings > Aircraft: an aircraft's name and its add form (its meters are maintenance.ts's). */
import type { AircraftCreateRequest } from '../api/aircraft-requests';

/** An aircraft as its row, page title and pickers show it: the tail, then its name if it has one ("N123AB – Cub"). */
export const aircraftLabel = (a: { tail_number: string; name: string | null }): string =>
  a.tail_number + (a.name ? ' – ' + a.name : '');

/** An aircraft's name as the add form and its page send it: trimmed, where a blank one is null (no name). */
export const aircraftNameInput = (input: string): string | null => input.trim() || null;

/** The add form's POST body: the tail trimmed and upper-cased, or null for a blank tail (nothing to send). */
export function aircraftAddRequest(tail: string, name: string): Required<AircraftCreateRequest> | null {
  const tail_number = tail.trim().toUpperCase();
  return tail_number ? { tail_number, name: aircraftNameInput(name) } : null;
}
