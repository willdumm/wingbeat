/**
 * Settings: the phone's accounts (switch, add, sign out), then the web's settings groups and
 * pages in its order (settingsPages() in src/shared/settings.ts; docs/mobile-app-plan.md,
 * phase 11, "The settings layout"): This Device, Your Account, and the active account's
 * instance under its name, led for an admin by Get Started while its checklist has a required
 * step left (use-setup-steps.ts). A page the app hasn't built yet is left out.
 */
import { useRouter } from 'expo-router';
import { Button, ContextMenu, Form, Host, Image, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { SETTINGS_SCOPE_CAPTIONS } from '@wingbeat/core/settings/groups';
import { useAccountActions } from '@/lib/account-actions';
import { useAccounts } from '@/lib/accounts-context';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow } from '@/lib/detail-row';
import { presence } from '@/lib/presence';
import { useDutyTab } from '@/lib/duty-tab';
import type { Account } from '@/lib/accounts';
import { SettingsLink } from '@/lib/settings-link';
import { BODY_SEMIBOLD } from '@/lib/text-styles';
import { useTokens } from '@/lib/theme';
import { useBusy } from '@/lib/use-busy';
import { useSetupSteps } from '@/lib/use-setup-steps';

const accountTitle = (a: Account) => a.appName ?? a.host;
// The user's name too, since an instance can have several of the phone's accounts.
const accountDetail = (a: Account) =>
  `${a.host} · ${a.user.name}` + (a.signedOut ? ' · signed out' : a.user.role === 'admin' ? ' · admin' : '');

export default function SettingsScreen() {
  const t = useTokens();
  const router = useRouter();
  const { accounts, active, setActive } = useAccounts();
  const dutyTab = useDutyTab();
  const [busy, run] = useBusy();
  const { confirmSignOut } = useAccountActions(run);
  const setupSteps = useSetupSteps(false);
  const signedIn = !!active && !active.signedOut;
  // The server's word on the role, as the pages check it, not the copy saved at sign-in.
  const admin = isAdmin(useBootstrap().bootstrap);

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
                  <DetailRow title={accountTitle(a)} detail={accountDetail(a)}
                    trailing={a.id === active?.id ? <Image systemName="checkmark" modifiers={[BODY_SEMIBOLD]} color={t['accent']} /> : undefined} />
                </Button>
              </ContextMenu.Trigger>
            </ContextMenu>
          ))}
          <Button label="Add Account" onPress={() => router.push('/add-account')} />
        </Section>

        {/* The web's scope captions as the footers. */}
        <Section title="This Device" footer={<Text>{SETTINGS_SCOPE_CAPTIONS.browser + '.'}</Text>}>
          <SettingsLink title="Appearance" systemImage="paintpalette" onPress={() => router.push('/settings/appearance')} />
          {/* A signed-out account has no flight store to clear. */}
          {signedIn && <SettingsLink title="Storage" systemImage="internaldrive" onPress={() => router.push('/settings/storage')} />}
          {signedIn && <SettingsLink title="Push Notifications" systemImage="bell.badge" onPress={() => router.push('/settings/push')} />}
          {signedIn && presence && (
            <SettingsLink title="Auto-Log Test" systemImage="dot.radiowaves.left.and.right" onPress={() => router.push('/settings/presence')} />
          )}
        </Section>

        {active && (
          <Section title="Your Account" footer={<Text>{SETTINGS_SCOPE_CAPTIONS.account + '.'}</Text>}>
            <SettingsLink title="Account" systemImage="person.crop.circle" onPress={() => router.push('/settings/account')} />
            {/* The duty log's home while its tab is hidden (duty-tab.ts). */}
            {signedIn && !dutyTab.shown && (
              <SettingsLink title="Duty Log" systemImage="calendar.badge.clock" onPress={() => router.push('/settings/duty')} />
            )}
          </Section>
        )}

        {signedIn && (
          <Section title={accountTitle(active)} footer={<Text>{SETTINGS_SCOPE_CAPTIONS.instance + '.'}</Text>}>
            {setupSteps && (
              <SettingsLink title="Get Started" systemImage="checklist" onPress={() => router.push('/settings/get-started')} />
            )}
            {admin && (
              <SettingsLink title="General" systemImage="gearshape" onPress={() => router.push('/settings/general')} />
            )}
            <SettingsLink title="Aircraft" systemImage="airplane" onPress={() => router.push('/settings/aircraft')} />
            <SettingsLink title="Pilots" systemImage="person.2" onPress={() => router.push('/settings/pilots')} />
            <SettingsLink title="Trackers" systemImage="antenna.radiowaves.left.and.right" onPress={() => router.push('/settings/trackers')} />
            {admin && (
              <SettingsLink title="Users" systemImage="person.3" onPress={() => router.push('/settings/users')} />
            )}
            {admin && (
              <SettingsLink title="Duty Limits" systemImage="scalemass" onPress={() => router.push('/settings/duty-limits')} />
            )}
            {admin && (
              <SettingsLink title="Notifications" systemImage="bell" onPress={() => router.push('/settings/notifications')} />
            )}
            {admin && (
              <SettingsLink title="Map Content" systemImage="map" onPress={() => router.push('/settings/map-content')} />
            )}
            <SettingsLink title="Export Flights" systemImage="square.and.arrow.up" onPress={() => router.push('/settings/export-flights')} />
            {/* The web's own analytics page, not one of its settings pages: after them. */}
            <SettingsLink title="Analytics" systemImage="chart.bar.xaxis" onPress={() => router.push('/settings/analytics')} />
          </Section>
        )}
      </Form>
    </Host>
  );
}
