/**
 * Settings: the phone's accounts (switch, add, sign out), then the web's settings groups and
 * pages in its order (settingsPages() in src/shared/settings.ts; docs/mobile-app-plan.md,
 * phase 11, "The settings layout"): This Device, Your Account, and the active account's
 * instance under its name, led for an admin by Get Started while its checklist has a required
 * step left (use-setup-steps.ts). A page the app hasn't built yet is left out. Until the instance's
 * pages are built, "Open on the Web" opens it in the browser (not an in-app one, where the
 * session wouldn't last), signed in by a device link.
 */
import { useRouter } from 'expo-router';
import { Linking } from 'react-native';
import { Button, ContextMenu, Form, HStack, Host, Image, Section, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { disabled, font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';
import { createDeviceLink } from '@wingbeat/core/api/me';
import { useAccountActions } from '@/lib/account-actions';
import { useAccounts } from '@/lib/accounts-context';
import { useDutyTab } from '@/lib/duty-tab';
import type { Account } from '@/lib/accounts';
import { SettingsLink } from '@/lib/settings-link';
import { useTokens } from '@/lib/theme';
import { useBusy } from '@/lib/use-busy';
import { useSetupSteps } from '@/lib/use-setup-steps';

const PRIMARY = foregroundStyle({ type: 'hierarchical', style: 'primary' });
const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });

const accountTitle = (a: Account) => a.appName ?? a.host;
// The user's name too, since an instance can have several of the phone's accounts.
const accountDetail = (a: Account) =>
  `${a.host} · ${a.user.name}` + (a.signedOut ? ' · signed out' : a.user.role === 'admin' ? ' · admin' : '');

export default function SettingsScreen() {
  const t = useTokens();
  const router = useRouter();
  const { accounts, active, client, setActive } = useAccounts();
  const dutyTab = useDutyTab();
  const [busy, run] = useBusy();
  const { confirmSignOut } = useAccountActions(run);
  const setupSteps = useSetupSteps(false);
  const signedIn = !!active && !active.signedOut;

  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[disabled(busy)]}>
        <Section title="Accounts" footer={accounts.length > 1 ? <Text>Tap an account to show it; touch and hold it to sign out.</Text> : undefined}>
          {accounts.map((a) => (
            <ContextMenu key={a.id}>
              <ContextMenu.Items>
                <Button role="destructive" label={a.signedOut ? 'Remove from This Phone' : 'Sign Out'} systemImage={a.signedOut ? 'trash' : 'rectangle.portrait.and.arrow.right'}
                  onPress={() => confirmSignOut(a)} />
              </ContextMenu.Items>
              <ContextMenu.Trigger>
                <Button onPress={() => setActive(a.id)}>
                  <HStack>
                    <VStack alignment="leading" spacing={2}>
                      <Text modifiers={[PRIMARY]}>{accountTitle(a)}</Text>
                      <Text modifiers={[font({ textStyle: 'footnote' }), SECONDARY]}>{accountDetail(a)}</Text>
                    </VStack>
                    <Spacer />
                    {a.id === active?.id && <Image systemName="checkmark" color={t['accent']} />}
                  </HStack>
                </Button>
              </ContextMenu.Trigger>
            </ContextMenu>
          ))}
          <Button label="Add Account" onPress={() => router.push('/add-account')} />
        </Section>

        {/* The web's scope captions (SCOPES in src/shared/settings.ts) as the footers. */}
        <Section title="This Device" footer={<Text>Saved on this phone only.</Text>}>
          <SettingsLink title="Appearance" systemImage="paintpalette" onPress={() => router.push('/settings/appearance')} />
          {/* A signed-out account has no flight store to clear. */}
          {signedIn && <SettingsLink title="Storage" systemImage="internaldrive" onPress={() => router.push('/settings/storage')} />}
          {signedIn && <SettingsLink title="Push Notifications" systemImage="bell.badge" onPress={() => router.push('/settings/push')} />}
        </Section>

        {active && (
          <Section title="Your Account" footer={<Text>Follows you to every device.</Text>}>
            <SettingsLink title="Account" systemImage="person.crop.circle" onPress={() => router.push('/settings/account')} />
            {/* The duty log's home while its tab is hidden (duty-tab.ts). */}
            {signedIn && !dutyTab.shown && (
              <SettingsLink title="Duty Log" systemImage="calendar.badge.clock" onPress={() => router.push('/settings/duty')} />
            )}
          </Section>
        )}

        {signedIn && (
          <Section title={accountTitle(active)} footer={<Text>Shared by everyone here; admins make changes. Its other settings are on the web for now.</Text>}>
            {setupSteps && (
              <SettingsLink title="Get Started" systemImage="checklist" onPress={() => router.push('/settings/get-started')} />
            )}
            {active.user.role === 'admin' && (
              <SettingsLink title="General" systemImage="gearshape" onPress={() => router.push('/settings/general')} />
            )}
            <SettingsLink title="Aircraft" systemImage="airplane" onPress={() => router.push('/settings/aircraft')} />
            <SettingsLink title="Pilots" systemImage="person.2" onPress={() => router.push('/settings/pilots')} />
            <SettingsLink title="Trackers" systemImage="antenna.radiowaves.left.and.right" onPress={() => router.push('/settings/trackers')} />
            {active.user.role === 'admin' && (
              <SettingsLink title="Users" systemImage="person.3" onPress={() => router.push('/settings/users')} />
            )}
            {active.user.role === 'admin' && (
              <SettingsLink title="Duty Limits" systemImage="scalemass" onPress={() => router.push('/settings/duty-limits')} />
            )}
            {active.user.role === 'admin' && (
              <SettingsLink title="Notifications" systemImage="bell" onPress={() => router.push('/settings/notifications')} />
            )}
            {active.user.role === 'admin' && (
              <SettingsLink title="Map Content" systemImage="map" onPress={() => router.push('/settings/map-content')} />
            )}
            {/* A browser already signed in goes straight to the dashboard (/join/<token>); the
                unused link expires in 15 minutes. */}
            <Button label="Open on the Web" systemImage="safari" modifiers={[disabled(!client)]}
              onPress={() => run('Couldn’t open the web', async () => {
                const { url } = await createDeviceLink(client!);
                await Linking.openURL(`https://${active.host}${url}?from=app`);
              })} />
          </Section>
        )}
      </Form>
    </Host>
  );
}
