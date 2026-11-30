/**
 * A user's email addresses, as the web's (settingsRenderEmails in src/shared/settings.ts):
 * the verified ones, which sign in and are removed by touch and hold or a swipe; those sent
 * a link that hasn't been opened yet, with when it expires; and a field whose Verify Email
 * sends a new one its link. The Account page shows the user's own, and a user's page in
 * Settings → Users an admin's view of theirs; each passes its requests and reload.
 */
import { useRef, useState } from 'react';
import { Button, ContextMenu, Image, Section, SwipeActions, Text, TextField, type TextFieldRef } from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled, disabled, keyboardType, onSubmit, submitLabel, textContentType, textInputAutocapitalization,
} from '@expo/ui/swift-ui/modifiers';
import type { EmailAddRequest, PendingEmail, UserEmail } from '@wingbeat/core/api/users';
import { emailAddRequest, pendingEmailDetail } from '@wingbeat/core/settings';
import { DetailRow } from './detail-row';
import { LoadedRows } from './loaded-rows';
import { useTokens } from './theme';
import { confirmDestructive, type RunAction } from './use-busy';
import type { Loaded } from './use-loaded';

export interface EmailOps {
  add: (body: EmailAddRequest) => Promise<unknown>;
  remove: (emailId: number) => Promise<unknown>;
}

export function EmailSection({ tz, loaded, what, ops, run, busy }: {
  tz: string;
  loaded: Pick<Loaded<{ emails: UserEmail[]; pending_emails: PendingEmail[] }>, 'data' | 'failed' | 'reload'>;
  /** What failed to load, in "Couldn’t load …" ("your email addresses"). */
  what: string;
  ops: EmailOps;
  run: RunAction;
  busy: boolean;
}) {
  const t = useTokens();
  const [newEmail, setNewEmail] = useState('');
  const field = useRef<TextFieldRef>(null);

  const removeEmail = (e: UserEmail) => confirmDestructive(
    run, `Remove ${e.email}?`, 'It will no longer sign in.', 'Remove', 'Couldn’t remove the address',
    async () => {
      await ops.remove(e.id);
      await loaded.reload();
    },
  );

  const sendLink = () => {
    const body = emailAddRequest(newEmail);
    if (!body || busy) return;
    run('Couldn’t send the verification email', async () => {
      await ops.add(body);
      await field.current?.clear();
      setNewEmail('');
      await loaded.reload();
    });
  };

  const removeButton = (e: UserEmail) => (
    <Button role="destructive" label="Remove" systemImage="trash" onPress={() => removeEmail(e)} />
  );
  const emailRow = (e: UserEmail) => (
    <SwipeActions key={e.id}>
      <ContextMenu>
        <ContextMenu.Items>{removeButton(e)}</ContextMenu.Items>
        <ContextMenu.Trigger><DetailRow title={e.email} detail="Verified" /></ContextMenu.Trigger>
      </ContextMenu>
      <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{removeButton(e)}</SwipeActions.Actions>
    </SwipeActions>
  );

  return (
    <Section title="Email Addresses" footer={<Text>Verified email addresses can be used to sign in.</Text>}>
      <LoadedRows loaded={loaded} what={what}>{(d) => (
        <>
          {d.emails.map(emailRow)}
          {d.pending_emails.map((p) => (
            <DetailRow key={p.email} title={p.email} detail={pendingEmailDetail(tz, p)}
              trailing={<Image systemName="envelope.badge" color={t['text-faint']} />} />
          ))}
        </>
      )}</LoadedRows>
      <TextField ref={field} placeholder="Add an address" onTextChange={setNewEmail}
        modifiers={[keyboardType('email-address'), textContentType('emailAddress'), textInputAutocapitalization('never'),
          autocorrectionDisabled(), submitLabel('send'), onSubmit(sendLink)]} />
      <Button label="Verify Email" modifiers={[disabled(!emailAddRequest(newEmail))]} onPress={sendLink} />
    </Section>
  );
}
