/**
 * Settings → Users → a user (params id), an admin's page for what the web's user row menu
 * does: the pilot they are (core's userPilotChoices; their duty log opens on it), saved as
 * it's picked; their email addresses when the instance sends email (email-section.tsx); and
 * Remove User. It loads the users itself (the pilot choices need the others'), and reloads
 * them after each change; the Users page reloads when it's shown again.
 */
import { Stack, useRouter } from 'expo-router';
import { Button, Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { addUserEmail, deleteUser, getUsers, removeUserEmail, updateUser } from '@wingbeat/core/api/users';
import { userDeletable, userDeleteQuestion, userEditable, userPilotChoices } from '@wingbeat/core/settings';
import { DELETE_ACCOUNT_KEEPS } from '@/lib/account-actions';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { EmailSection } from '@/lib/email-section';
import { Placeholder } from '@/lib/placeholder';
import { useIntParam } from '@/lib/route-params';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

export default function UserScreen() {
  const id = useIntParam('id');
  const router = useRouter();
  const { client } = useAccounts();
  const { bootstrap, reload } = useBootstrap();
  const [busy, run] = useBusy();
  const admin = bootstrap?.me.role === 'admin';
  const users = useLoaded(admin ? getUsers : null);

  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can manage users." />;
  if (users.failed && !users.data) return <Placeholder text={`Couldn’t load the users: ${users.failed}`} />;
  if (!users.data) return <Placeholder />;
  const user = users.data.users.find((u) => u.id === id);
  if (!user || !userEditable(user)) return <Placeholder text="This user isn’t on the server any more." />;
  const { pilots } = bootstrap;
  const choices = userPilotChoices(user, users.data.users, pilots);

  // Bootstrap too, since it's the admin's own pilot when they pick theirs.
  const setPilot = (pilotId: number | null) => run('Couldn’t save the pilot', async () => {
    await updateUser(client, user.id, { pilot_id: pilotId });
    await users.reload();
    if (user.id === bootstrap.me.id) await reload();
  });
  const remove = () => confirmDestructive(run, 'Remove User?', userDeleteQuestion(user), 'Remove', 'Couldn’t remove the user',
    async () => {
      await deleteUser(client, user.id);
      router.back();
    });

  return (
    <>
      <Stack.Screen options={{ title: user.name }} />
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          {pilots.length > 0 && (
            <Section footer={<Text>The duty log opens on their pilot. A pilot already designated for another user isn’t offered.</Text>}>
              <ChoicePicker label="Pilot" value={user.pilot_id ?? null} onChange={setPilot}
                choices={[{ value: null, label: 'Not a Pilot' }, ...choices.map((p) => ({ value: p.id, label: p.name }))]} />
            </Section>
          )}
          {bootstrap.instance.email && (
            <EmailSection tz={bootstrap.instance.timezone} what="their email addresses" run={run} busy={busy}
              loaded={{ data: { emails: user.emails ?? [], pending_emails: user.pending_emails ?? [] }, failed: null, reload: users.reload }}
              ops={{ add: (body) => addUserEmail(client, user.id, body), remove: (emailId) => removeUserEmail(client, user.id, emailId) }} />
          )}
          {userDeletable(user, bootstrap.me.id) && (
            <Section footer={<Text>{`Signs them out of every device. ${DELETE_ACCOUNT_KEEPS}`}</Text>}>
              <Button role="destructive" label="Remove User" onPress={remove} />
            </Section>
          )}
        </Form>
      </Host>
    </>
  );
}
