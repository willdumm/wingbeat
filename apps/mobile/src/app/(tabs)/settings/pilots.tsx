/**
 * Settings → Pilots (under the instance), the web's Pilots page: every pilot, with the default
 * duty in force today (core's pilotDetail) and a Hidden tag on a hidden one. They're
 * bootstrap's, which the rest of the app shows pilots from, so a change reloads it.
 * An admin's tap opens the pilot's page (pilot.tsx) and + adds one; touch and hold, or a
 * swipe, opens their duty log or hides or shows them. Everyone else's tap opens the duty log.
 */
import { Stack, useRouter } from 'expo-router';
import { Button, Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import type { Pilot } from '@wingbeat/core/api/pilots';
import { pilotDetail } from '@wingbeat/core/settings/pilots';
import { useAccounts } from '@/lib/accounts-context';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { useDutyTab } from '@/lib/duty-tab';
import { EmptyState } from '@/lib/empty-state';
import { EditItem, MenuRow } from '@/lib/menu-row';
import { usePilotActions } from '@/lib/pilot-actions';
import { Placeholder } from '@/lib/placeholder';
import { useBusy } from '@/lib/use-busy';
import { useNow } from '@/lib/use-now';

export default function PilotsScreen() {
  const router = useRouter();
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const { base } = useDutyTab();
  const [busy, run] = useBusy();
  const { setShown } = usePilotActions(run);
  const now = useNow(60_000);
  if (!bootstrap?.instance || !client) return <Placeholder />;
  const tz = bootstrap.instance.timezone;
  const admin = isAdmin(bootstrap);
  const { pilots } = bootstrap;

  const openPage = (p: Pilot) => router.push({ pathname: '/settings/pilot', params: { id: String(p.id) } });
  const openDuty = (p: Pilot) => router.navigate({ pathname: base, params: { pilot: String(p.id) } });

  const dutyButton = (p: Pilot) => <Button label="Duty Log" systemImage="calendar.badge.clock" onPress={() => openDuty(p)} />;
  const shownButton = (p: Pilot) => (
    <Button label={p.active ? 'Hide' : 'Show'} systemImage={p.active ? 'eye.slash' : 'eye'} onPress={() => setShown(p, !p.active)} />
  );

  const row = (p: Pilot) => {
    const content = <DetailRow title={p.name} detail={pilotDetail(tz, now, p)} trailing={p.active ? undefined : <RowTag text="Hidden" />} />;
    if (!admin) return <Button key={p.id} onPress={() => openDuty(p)}>{content}</Button>;
    return (
      <MenuRow key={p.id} onOpen={() => openPage(p)} fullSwipe
        menu={<>{dutyButton(p)}<EditItem onPress={() => openPage(p)} />{shownButton(p)}</>}
        trailing={shownButton(p)} leading={dutyButton(p)}>
        {content}
      </MenuRow>
    );
  };

  const add = admin && (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add Pilot" onPress={() => router.push('/settings/pilot')} />
    </Stack.Toolbar>
  );
  if (pilots.length === 0) {
    return (
      <>
        {add}
        <EmptyState title="No Pilots" systemImage="person.2"
          description={admin ? 'Tap + to add one. Add pilots before trackers, so new flights are assigned automatically.' : 'An admin adds them.'} />
      </>
    );
  }
  return (
    <>
      {add}
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section footer={<Text>{admin
            ? 'Tap a pilot to edit them. Touch and hold or swipe for their duty log, or to hide them from the filters and lists.'
            : 'Tap a pilot for their duty log. Hidden pilots aren’t offered in the filters and lists.'}</Text>}>
            {pilots.map(row)}
          </Section>
        </Form>
      </Host>
    </>
  );
}
