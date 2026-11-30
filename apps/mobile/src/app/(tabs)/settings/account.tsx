/**
 * Settings → Account (under Your Account), the web's Account page: the devices the user is
 * signed in on (rename, sign out), their email addresses when the instance sends email, and
 * signing the active account out of this phone or deleting it (account-actions.ts). The rows'
 * names, details and request bodies are core's (settings.ts), as the web's.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import {
  Button, ContextMenu, Form, HStack, Host, Image, ProgressView, Section, Spacer, SwipeActions, Text, TextField, VStack,
  type TextFieldRef,
} from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled, disabled, font, foregroundStyle, keyboardType, onSubmit, submitLabel,
  textContentType, textInputAutocapitalization,
} from '@expo/ui/swift-ui/modifiers';
import {
  addMyEmail, deleteSession, getMyEmails, getSessions, removeMyEmail, renameSession, type Session,
} from '@wingbeat/core/api/me';
import type { UserEmail } from '@wingbeat/core/api/users';
import { deviceDetail, deviceLabel, deviceRenameRequest, emailAddRequest, pendingEmailDetail } from '@wingbeat/core/settings';
import { DELETE_ACCOUNT_KEEPS, useAccountActions } from '@/lib/account-actions';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { Placeholder } from '@/lib/placeholder';
import { useTokens } from '@/lib/theme';
import { useBusy, type RunAction } from '@/lib/use-busy';
import { useLoaded, type Loaded } from '@/lib/use-loaded';

const PRIMARY = foregroundStyle({ type: 'hierarchical', style: 'primary' });
const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });
const FOOTNOTE = font({ textStyle: 'footnote' });

/** A row's title with its detail under it, and anything trailing at the right. */
function DetailRow({ title, detail, trailing }: { title: string; detail?: string; trailing?: ReactNode }) {
  return (
    <HStack>
      <VStack alignment="leading" spacing={2}>
        <Text modifiers={[PRIMARY]}>{title}</Text>
        {!!detail && <Text modifiers={[FOOTNOTE, SECONDARY]}>{detail}</Text>}
      </VStack>
      <Spacer />
      {trailing}
    </HStack>
  );
}

/** A section's rows once loaded; a spinner until then, or why the load failed. */
function LoadedRows<T>({ loaded, what, children }: { loaded: Loaded<T>; what: string; children: (data: T) => ReactNode }) {
  if (loaded.data) return children(loaded.data);
  if (loaded.failed) return <DetailRow title={`Couldn’t load ${what}`} detail={loaded.failed} />;
  return <ProgressView />;
}

/** A confirmation whose destructive button runs `action` (with `run`'s busy state and failure Alert). */
function confirmDestructive(run: RunAction, title: string, message: string, label: string, failure: string, action: () => Promise<void>) {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: label, style: 'destructive', onPress: () => run(failure, action) },
  ]);
}

export default function AccountScreen() {
  const t = useTokens();
  const router = useRouter();
  const { active, client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const { confirmSignOut, confirmDelete } = useAccountActions(run);
  const sendsEmail = !!bootstrap?.instance?.email;
  const sessions = useLoaded(getSessions);
  const emails = useLoaded(sendsEmail ? getMyEmails : null);
  const [newEmail, setNewEmail] = useState('');
  const emailField = useRef<TextFieldRef>(null);

  // The page is the account it opened on: removing or deleting that one makes another active.
  const [shownId] = useState(active?.id);
  useEffect(() => {
    if (active?.id !== shownId && router.canGoBack()) router.back();
  }, [active?.id, shownId, router]);

  if (!active) return <Placeholder />;
  // The rows' dates are in the operator's timezone, and this phone's own row is the session
  // bootstrap names: a signed-in account waits for it.
  if (!active.signedOut && !bootstrap) return <Placeholder />;
  // Only the signed-in sections use these, and they have bootstrap.
  const tz = bootstrap?.instance?.timezone ?? 'UTC';
  const thisSession = bootstrap?.me.session_id;

  // The web's inline rename form, as an Alert with a text field. Alert.prompt is iOS only, as
  // this screen's SwiftUI is: Android's version needs an AlertDialog with a TextField.
  const rename = (s: Session) => Alert.prompt('Rename Device', undefined, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Save', onPress: (name?: string) => run('Couldn’t rename the device', async () => {
        await renameSession(client!, s.id, deviceRenameRequest(name ?? ''));
        await sessions.reload();
      }),
    },
  ], 'plain-text', s.device_name ?? '');

  // This phone's own session signs the account out of the phone, as Sign Out below does.
  const signOutDevice = (s: Session) => s.id === thisSession ? confirmSignOut(active) : confirmDestructive(
    run, `Sign out “${deviceLabel(s)}”?`, 'It will have to sign in again.', 'Sign Out', 'Couldn’t sign out the device',
    async () => {
      await deleteSession(client!, s.id);
      await sessions.reload();
    },
  );

  const removeEmail = (e: UserEmail) => confirmDestructive(
    run, `Remove ${e.email}?`, 'It will no longer sign in.', 'Remove', 'Couldn’t remove the address',
    async () => {
      await removeMyEmail(client!, e.id);
      await emails.reload();
    },
  );

  const sendEmailLink = () => {
    const body = emailAddRequest(newEmail);
    if (!body || busy) return;
    run('Couldn’t send the verification email', async () => {
      await addMyEmail(client!, body);
      await emailField.current?.clear();
      setNewEmail('');
      await emails.reload();
    });
  };

  const signOutButton = (s: Session) => (
    <Button role="destructive" label="Sign Out" systemImage="rectangle.portrait.and.arrow.right" onPress={() => signOutDevice(s)} />
  );
  const renameButton = (s: Session) => <Button label="Rename" systemImage="pencil" onPress={() => rename(s)} />;

  // Tap to rename; touch and hold, or swipe, to rename or sign out.
  const deviceRow = (s: Session) => (
    <SwipeActions key={s.id}>
      <ContextMenu>
        <ContextMenu.Items>
          {renameButton(s)}
          {signOutButton(s)}
        </ContextMenu.Items>
        <ContextMenu.Trigger>
          <Button onPress={() => rename(s)}>
            <DetailRow title={deviceLabel(s)} detail={deviceDetail(tz, s)}
              trailing={s.id === thisSession ? <Text modifiers={[FOOTNOTE, SECONDARY]}>This Phone</Text> : undefined} />
          </Button>
        </ContextMenu.Trigger>
      </ContextMenu>
      <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{signOutButton(s)}</SwipeActions.Actions>
      <SwipeActions.Actions edge="leading">{renameButton(s)}</SwipeActions.Actions>
    </SwipeActions>
  );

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
    <Host style={{ flex: 1 }}>
      <Form modifiers={[disabled(busy)]}>
        {!active.signedOut && (
          <Section title="Devices" footer={<Text>Tap a device to rename it. Touch and hold or swipe it to sign it out.</Text>}>
            <LoadedRows loaded={sessions} what="your devices">{(d) => d.sessions.map(deviceRow)}</LoadedRows>
          </Section>
        )}
        {/* As the web's, only when the instance sends email. */}
        {!active.signedOut && sendsEmail && (
          <Section title="Email Addresses" footer={<Text>Verified email addresses can be used to sign in.</Text>}>
            <LoadedRows loaded={emails} what="your email addresses">{(d) => (
              <>
                {d.emails.map(emailRow)}
                {d.pending_emails.map((p) => (
                  <DetailRow key={p.email} title={p.email} detail={pendingEmailDetail(tz, p)}
                    trailing={<Image systemName="envelope.badge" color={t['text-faint']} />} />
                ))}
              </>
            )}</LoadedRows>
            <TextField ref={emailField} placeholder="Add an address" onTextChange={setNewEmail}
              modifiers={[keyboardType('email-address'), textContentType('emailAddress'), textInputAutocapitalization('never'),
                autocorrectionDisabled(), submitLabel('send'), onSubmit(sendEmailLink)]} />
            <Button label="Verify Email" modifiers={[disabled(!emailAddRequest(newEmail))]} onPress={sendEmailLink} />
          </Section>
        )}
        <Section footer={<Text>{`${active.user.name} on ${active.host}.`}</Text>}>
          <Button label={active.signedOut ? 'Remove from This Phone' : 'Sign Out'} onPress={() => confirmSignOut(active)} />
        </Section>
        {!active.signedOut && (
          <Section title="Delete Account" footer={<Text>{`Signs out all your devices. ${DELETE_ACCOUNT_KEEPS}`}</Text>}>
            <Button role="destructive" label="Delete My Account" modifiers={[disabled(!client)]} onPress={confirmDelete} />
          </Section>
        )}
      </Form>
    </Host>
  );
}
