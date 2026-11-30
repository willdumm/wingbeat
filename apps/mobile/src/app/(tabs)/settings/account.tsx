/**
 * Settings → Account (under Your Account): signing the active account out of this phone, and
 * deleting it (account-actions.ts). The web's Devices and Email addresses come in phase 11,
 * step 3.
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { Button, Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { DELETE_ACCOUNT_KEEPS, useAccountActions } from '@/lib/account-actions';
import { useAccounts } from '@/lib/accounts-context';
import { Placeholder } from '@/lib/placeholder';
import { useBusy } from '@/lib/use-busy';

export default function AccountScreen() {
  const router = useRouter();
  const { active, client } = useAccounts();
  const [busy, run] = useBusy();
  const { confirmSignOut, confirmDelete } = useAccountActions(run);
  // The page is the account it opened on: removing or deleting that one makes another active.
  const [shownId] = useState(active?.id);
  useEffect(() => {
    if (active?.id !== shownId && router.canGoBack()) router.back();
  }, [active?.id, shownId, router]);
  if (!active) return <Placeholder />;

  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[disabled(busy)]}>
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
