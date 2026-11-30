/**
 * Settings → Account (under Your Account), the web's Account page: the devices the user is
 * signed in on (rename, sign out), Add Phone (a device link's QR code, the web's Get link),
 * their email addresses when the instance sends email (email-section.tsx), and signing the
 * active account out of this phone or deleting it (account-actions.ts). The rows' names,
 * details and request bodies are core's (settings.ts), as the web's.
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { Button, ContextMenu, Form, Host, Section, SwipeActions, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import {
  addMyEmail, createDeviceLink, deleteSession, getMyEmails, getSessions, removeMyEmail, renameSession, type Session,
} from '@wingbeat/core/api/me';
import { DEVICE_LINK_TITLE, deviceDetail, deviceLabel, deviceRenameRequest } from '@wingbeat/core/settings';
import { DELETE_ACCOUNT_KEEPS, useAccountActions } from '@/lib/account-actions';
import { useAccounts } from '@/lib/accounts-context';
import { origin } from '@/lib/api';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { EmailSection } from '@/lib/email-section';
import { LoadedRows } from '@/lib/loaded-rows';
import { Placeholder } from '@/lib/placeholder';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

export default function AccountScreen() {
  const router = useRouter();
  const { active, client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const { confirmSignOut, confirmDelete } = useAccountActions(run);
  const sendsEmail = !!bootstrap?.instance?.email;
  const sessions = useLoaded(getSessions);
  const emails = useLoaded(sendsEmail ? getMyEmails : null);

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

  // The web's Get link: a link that signs another device in as this user, as a QR code for
  // the other phone's camera or the app's scanner. The browser it opens in is a new device.
  const addPhone = () => run('Couldn’t get a sign-in link', async () => {
    const { url } = await createDeviceLink(client!);
    router.push({
      pathname: '/settings/link',
      params: {
        url: origin(active.host) + url,
        title: DEVICE_LINK_TITLE,
        footer: `Scan it with the other phone’s camera, or in Wingbeat with Add Account → Scan a Code. It signs in as ${active.user.name}.`,
      },
    });
  });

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
              trailing={s.id === thisSession ? <RowTag text="This Phone" /> : undefined} />
          </Button>
        </ContextMenu.Trigger>
      </ContextMenu>
      <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{signOutButton(s)}</SwipeActions.Actions>
      <SwipeActions.Actions edge="leading">{renameButton(s)}</SwipeActions.Actions>
    </SwipeActions>
  );

  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[disabled(busy)]}>
        {!active.signedOut && (
          <Section title="Devices" footer={<Text>Tap a device to rename it. Touch and hold or swipe it to sign it out.</Text>}>
            <LoadedRows loaded={sessions} what="your devices">{(d) => d.sessions.map(deviceRow)}</LoadedRows>
            <Button label="Add Phone" systemImage="qrcode" modifiers={[disabled(!client)]} onPress={addPhone} />
          </Section>
        )}
        {/* As the web's, only when the instance sends email. */}
        {!active.signedOut && sendsEmail && (
          <EmailSection tz={tz} loaded={emails} what="your email addresses" run={run} busy={busy}
            ops={{ add: (body) => addMyEmail(client!, body), remove: (id) => removeMyEmail(client!, id) }} />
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
