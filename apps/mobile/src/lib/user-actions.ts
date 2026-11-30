/**
 * Removing a user, as Settings → Users' rows and a user's page both offer it: asked first,
 * then `onDone` (the list reloads; the user's page closes).
 */
import type { ApiClient } from '@wingbeat/core/api/client';
import { deleteUser, type User } from '@wingbeat/core/api/users';
import { userDeleteQuestion } from '@wingbeat/core/settings/users';
import { confirmDestructive, type RunAction } from './use-busy';

export const removeUser = (run: RunAction, client: ApiClient, user: User, onDone: () => unknown) =>
  confirmDestructive(run, 'Remove User?', userDeleteQuestion(user), 'Remove', 'Couldn’t remove the user', async () => {
    await deleteUser(client, user.id);
    await onDone();
  });
