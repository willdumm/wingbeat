/**
 * Signing an account out of the phone and deleting it, each behind a confirmation: the
 * Accounts list's context menu and Settings → Account both offer them. Deleting the account
 * is App Review's requirement for an app where an account can be created
 * (docs/mobile-app-plan.md, "Account deletion").
 */
import { Alert } from 'react-native';
import { deleteMe } from '@wingbeat/core/api/me';
import { useAccounts } from './accounts-context';
import type { Account } from './accounts';
import type { RunAction } from './use-busy';

// The web's DELETE_ACCOUNT_KEEPS (src/shared/settings.ts).
export const DELETE_ACCOUNT_KEEPS = 'Flights, duty days and edit history stay with the operator.';

export function useAccountActions(run: RunAction) {
  const { active, client, remove, signOut } = useAccounts();

  // A signed-out account's session is already gone, so it's only removed from the phone.
  const confirmSignOut = (a: Account) => a.signedOut
    ? Alert.alert('Remove this account?', `${a.user.name} on ${a.host}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => run('Couldn’t remove the account', () => remove(a.id)) },
    ])
    : Alert.alert('Sign out?', `${a.user.name} on ${a.host}. You can add it again with Sign in with Browser or a new code.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => run('Couldn’t sign out', () => signOut(a.id)) },
    ]);

  // The active account, the one `client` is the session of.
  const confirmDelete = () => active && Alert.alert(
    'Delete your account?',
    `This deletes ${active.user.name} on ${active.host} and signs out all your devices. ${DELETE_ACCOUNT_KEEPS}`,
    [
      { text: 'Cancel', style: 'cancel' },
      {
        // Deleted on the server, then removed from the phone: each step's failure says which.
        text: 'Delete', style: 'destructive', onPress: () => run('Couldn’t delete your account', async () => {
          if (!client) throw new Error('This account isn’t signed in.');
          await deleteMe(client);
          await run('Your account is deleted, but couldn’t be removed from this phone', async () => {
            await remove(active.id);
            Alert.alert('Account deleted', `${active.user.name} on ${active.host} is deleted.`);
          });
        }),
      },
    ],
  );

  return { confirmSignOut, confirmDelete };
}
