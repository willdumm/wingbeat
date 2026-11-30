/**
 * Settings → Users → + (a modal), the web's Invite someone: the name, an email address when
 * the instance sends email (it's emailed the invite), and the role. Create Link sends core's
 * inviteRequest, as the web's, and the modal becomes the new invite's link (link.tsx).
 */
import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Form, Host, Section, Text, TextField } from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled, disabled, keyboardType, textContentType, textInputAutocapitalization,
} from '@expo/ui/swift-ui/modifiers';
import { createInvite } from '@wingbeat/core/api/users';
import { inviteLinkTitle, inviteRequest } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { Placeholder } from '@/lib/placeholder';
import { useBusy } from '@/lib/use-busy';

type Role = 'viewer' | 'admin';
const ROLES: { value: Role; label: string }[] = [{ value: 'viewer', label: 'Viewer' }, { value: 'admin', label: 'Admin' }];

export default function InviteScreen() {
  const router = useRouter();
  const { active, client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  if (!bootstrap?.instance || !client || !active) return <Placeholder />;
  const sendsEmail = !!bootstrap.instance.email;

  const body = inviteRequest({ name, role, email }, sendsEmail);
  const create = () => body && run('Couldn’t create the invite', async () => {
    const data = await createInvite(client, body);
    router.replace({
      pathname: '/settings/link',
      params: { url: `https://${active.host}${data.url}`, title: inviteLinkTitle(body, data.emailed) },
    });
  });

  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !body} onPress={create}>Create Link</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Name">
            <TextField placeholder="Their name" onTextChange={setName}
              modifiers={[textInputAutocapitalization('words'), autocorrectionDisabled()]} />
          </Section>
          {sendsEmail && (
            <Section title="Email" footer={<Text>Optional. The invite is emailed to it; leave it blank to share the link yourself.</Text>}>
              <TextField placeholder="name@example.com" onTextChange={setEmail}
                modifiers={[keyboardType('email-address'), textContentType('emailAddress'), textInputAutocapitalization('never'),
                  autocorrectionDisabled()]} />
            </Section>
          )}
          <Section title="Role" footer={<Text>Admins can change the settings here; viewers can’t.</Text>}>
            <ChoicePicker label="Role" value={role} onChange={setRole} choices={ROLES} style="segmented" />
          </Section>
        </Form>
      </Host>
    </>
  );
}
