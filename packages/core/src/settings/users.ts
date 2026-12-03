/** Settings > Users: the user and invite rows, a user's pilot choices, and the invite form. */
import { fmtTzDate } from '../time';
import { plural } from '../format';
import type { Me } from '../api/bootstrap';
import type { InviteRequest } from '../api/users-requests';

export type Role = Me['role'];
const roleLabel = (role: Role) => (role === 'admin' ? 'Admin' : 'Viewer');

/** The roles an invite can give, as the invite form offers them. */
export const ROLE_CHOICES: { value: Role; label: string }[] = (['viewer', 'admin'] as const).map((value) => ({ value, label: roleLabel(value) }));

/** A user as the Users page lists them, with what the server says about them. */
interface UserRowFields {
  id: number;
  role: Role;
  is_env_admin: number;
  pilot_id?: number | null;
  device_count: number;
  emails?: { email: string }[];
  pending_emails?: { email: string }[];
}

/** Under a user's name: their role, the shared account's tag, devices, the pilot they are and their addresses. */
export function userDetail(user: UserRowFields, pilots: { id: number; name: string }[]): string {
  const parts = [roleLabel(user.role)];
  if (user.is_env_admin) parts.push('Shared account');
  parts.push(plural(user.device_count, 'device', 'devices'));
  const pilot = user.pilot_id != null ? pilots.find((p) => p.id === user.pilot_id) : null;
  if (pilot) parts.push('Pilot ' + pilot.name);
  for (const e of user.emails ?? []) parts.push(e.email);
  for (const e of user.pending_emails ?? []) parts.push(e.email + ' (not verified)');
  return parts.join(' · ');
}

/** Whether an admin can change a user: not the shared account (an environment admin), which isn't stored as a user. */
export const userEditable = (user: { is_env_admin: number }): boolean => !user.is_env_admin;

/** Whether an admin can delete a user: an editable one other than themselves. */
export const userDeletable = (user: { id: number; is_env_admin: number }, meId: number | undefined): boolean =>
  userEditable(user) && user.id !== meId;

/** The question before deleting a user. */
export const userDeleteQuestion = (user: { name: string }): string =>
  'Remove ' + user.name + '? All their sessions will be deleted.';

/**
 * The pilots a user can be designated (the app's duty log opens on theirs): the shown ones not
 * already another user's (the server refuses a second link), and theirs whatever it is.
 */
export function userPilotChoices<P extends { id: number; active: number | boolean }>(
  user: { id: number; pilot_id?: number | null },
  users: { id: number; pilot_id?: number | null }[],
  pilots: P[],
): P[] {
  const taken = new Set(users.filter((u) => u.id !== user.id && u.pilot_id != null).map((u) => u.pilot_id));
  return pilots.filter((p) => p.id === user.pilot_id || (p.active && !taken.has(p.id)));
}

/** Under an invite's name: the role it gives, where it was emailed, and when it expires. */
export const inviteDetail = (tz: string, invite: { invited_role: Role; email?: string | null; expires_at: number }): string =>
  roleLabel(invite.invited_role) + (invite.email ? ' · Emailed to ' + invite.email : '') + ' · Expires ' + fmtTzDate(tz, invite.expires_at);

/** An invite's link's path, which the page puts on its origin. */
export const invitePath = (invite: { token: string }): string => '/join/' + invite.token;

/**
 * The invite form's POST body, or null for a blank name (nothing to send). The email is sent
 * only when the instance sends email and one is entered.
 */
export function inviteRequest(f: { name: string; role: Role; email: string }, sendsEmail: boolean): (InviteRequest & { name: string; role: Role }) | null {
  const name = f.name.trim();
  if (!name) return null;
  const email = sendsEmail ? f.email.trim() : '';
  return email ? { name, role: f.role, email } : { name, role: f.role };
}

/** Over an invite's link: where a new one was emailed, or whom it's for (an open invite's: `{ name: invited_name }`, false). */
export const inviteLinkTitle = (body: { name: string; email?: string | null }, emailed: boolean | undefined): string =>
  emailed ? 'Invite emailed to ' + body.email + '. Its link, to share another way:' : 'Invite link for ' + body.name;
