/** Settings > Account: the user's device and email rows, and their request bodies. */
import { fmtTzDate } from '../time';
import type { SessionRenameRequest } from '../api/me-requests';
import type { EmailAddRequest } from '../api/users-requests';

/** A device's name in its row, and in the sign-out confirmation. */
export const deviceLabel = (session: { device_name: string | null }): string => session.device_name ?? 'Unnamed device';

/** Under a device's name: when it was last used (its session's last_seen_at). */
export const deviceDetail = (tz: string, session: { last_seen_at: number }): string =>
  'Last seen ' + fmtTzDate(tz, session.last_seen_at);

/** What deleting an account leaves behind, after what it signs out. */
export const DELETE_ACCOUNT_KEEPS = 'Flights, duty days and edit history stay with the operator.';

/** Over a device link (POST /api/me/device-link), which signs another device in for 15 minutes. */
export const DEVICE_LINK_TITLE = 'Sign-in link — valid for 15 minutes';

/** The rename's PATCH body: the name trimmed, where an empty one clears it. */
export const deviceRenameRequest = (name: string): SessionRenameRequest => ({ device_name: name.trim() });

/** Under an address sent a link that hasn't been opened yet. */
export const pendingEmailDetail = (tz: string, pending: { expires_at: number }): string =>
  'Verification link sent · Expires ' + fmtTzDate(tz, pending.expires_at);

/** The POST body that sends an address its link, or null for a blank field (nothing to send). */
export function emailAddRequest(input: string): EmailAddRequest | null {
  const email = input.trim();
  return email ? { email } : null;
}
