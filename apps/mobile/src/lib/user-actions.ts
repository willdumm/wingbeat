/**
 * Removing a user, as Settings → Users' rows and a user's page both offer it: asked first,
 * then `onDone` (the list reloads; the user's page closes).
 */
import { deleteUser, type User } from '@wingbeat/core/api/users';
import { userDeleteQuestion } from '@wingbeat/core/settings';
import { useAccounts } from './accounts-context';
import { confirmDestructive, type RunAction } from './use-busy';

export function useUserActions(run: RunAction) {
  const { client } = useAccounts();

  const remove = (user: User, onDone: () => unknown) => confirmDestructive(run, 'Remove User?', userDeleteQuestion(user), 'Remove',
    'Couldn’t remove the user', async () => {
      if (!client) return;
      await deleteUser(client, user.id);
      await onDone();
    });

  return { remove };
}
