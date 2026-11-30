/**
 * Signing an account out of the phone and deleting it, each behind a confirmation: the
 * Accounts list's context menu and Settings → Account both offer them. Deleting the account
 * is App Review's requirement for an app where an account can be created
 * (docs/mobile-app-plan.md, "Account deletion").
 */
import { Alert } from 'react-native';
import { deleteMe } from '@wingbeat/core/api/me';
import { DELETE_ACCOUNT_KEEPS } from '@wingbeat/core/settings/account';
import { useAccounts } from './accounts-context';
import type { Account } from './accounts';
import { confirmDestructive, type RunAction } from './use-busy';

export function useAccountActions(run: RunAction) {
  const { active, client, remove, signOut } = useAccounts();

  // A signed-out account's session is already gone, so it's only removed from the phone.
  const confirmSignOut = (a: Account) => a.signedOut
    ? confirmDestructive(run, 'Remove this account?', `${a.user.name} on ${a.host}.`, 'Remove', 'Couldn’t remove the account',
      () => remove(a.id))
    : confirmDestructive(run, 'Sign out?', `${a.user.name} on ${a.host}. You can add it again with Sign in with Browser or a new code.`,
      'Sign out', 'Couldn’t sign out', () => signOut(a.id));

  // The active account, the one `client` is the session of.
  // Deleted on the server, then removed from the phone: each step's failure says which.
  const confirmDelete = () => active && confirmDestructive(run, 'Delete your account?',
    `This deletes ${active.user.name} on ${active.host} and signs out all your devices. ${DELETE_ACCOUNT_KEEPS}`,
    'Delete', 'Couldn’t delete your account', async () => {
      if (!client) throw new Error('This account isn’t signed in.');
      await deleteMe(client);
      await run('Your account is deleted, but couldn’t be removed from this phone', async () => {
        await remove(active.id);
        Alert.alert('Account deleted', `${active.user.name} on ${active.host} is deleted.`);
      });
    });

  return { confirmSignOut, confirmDelete };
}
