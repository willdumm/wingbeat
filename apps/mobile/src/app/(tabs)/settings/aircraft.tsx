/**
 * Settings → Aircraft (under the instance), the web's Aircraft page: every aircraft as its tail
 * and name (core's aircraftLabel), with a Hidden tag on a hidden one. They're bootstrap's,
 * which the rest of the app shows aircraft from, so a change reloads it.
 * A tap opens the aircraft's page (aircraft-info.tsx), with its meters; an admin's + adds one,
 * and touch and hold, or a swipe, hides or shows one.
 */
import { Stack, useRouter } from 'expo-router';
import { Button, Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import type { Aircraft } from '@wingbeat/core/api/aircraft';
import { aircraftLabel } from '@wingbeat/core/settings/aircraft';
import { useAircraftActions } from '@/lib/aircraft-actions';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { EmptyState } from '@/lib/empty-state';
import { EditItem, MenuRow } from '@/lib/menu-row';
import { Placeholder } from '@/lib/placeholder';
import { useBusy } from '@/lib/use-busy';

export default function AircraftScreen() {
  const router = useRouter();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const { setShown } = useAircraftActions(run);
  if (!bootstrap?.instance) return <Placeholder />;
  const admin = isAdmin(bootstrap);
  const { aircraft } = bootstrap;

  const openPage = (a: Aircraft) => router.push({ pathname: '/settings/aircraft-info', params: { tail: a.tail_number } });
  const shownButton = (a: Aircraft) => (
    <Button label={a.active ? 'Hide' : 'Show'} systemImage={a.active ? 'eye.slash' : 'eye'} onPress={() => setShown(a, !a.active)} />
  );

  const row = (a: Aircraft) => {
    const content = <DetailRow title={aircraftLabel(a)} trailing={a.active ? undefined : <RowTag text="Hidden" />} />;
    if (!admin) return <Button key={a.tail_number} onPress={() => openPage(a)}>{content}</Button>;
    return (
      <MenuRow key={a.tail_number} onOpen={() => openPage(a)} fullSwipe
        menu={<><EditItem onPress={() => openPage(a)} />{shownButton(a)}</>} trailing={shownButton(a)}>
        {content}
      </MenuRow>
    );
  };

  const add = admin && (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add Aircraft" onPress={() => router.push('/settings/aircraft-info')} />
    </Stack.Toolbar>
  );
  if (aircraft.length === 0) {
    return (
      <>
        {add}
        <EmptyState title="No Aircraft" systemImage="airplane"
          description={admin ? 'Tap + to add one.' : 'An admin adds them.'} />
      </>
    );
  }
  return (
    <>
      {add}
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section footer={<Text>{admin
            ? 'Tap an aircraft for its name and meters. Touch and hold or swipe to hide it from the filters and lists.'
            : 'Tap an aircraft for its meters. Hidden aircraft aren’t offered in the filters and lists.'}</Text>}>
            {aircraft.map(row)}
          </Section>
        </Form>
      </Host>
    </>
  );
}
