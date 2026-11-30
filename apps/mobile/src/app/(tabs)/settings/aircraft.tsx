/**
 * Settings → Aircraft (under the instance), the web's Aircraft page: every aircraft as its tail
 * and name (core's aircraftLabel), with a Hidden tag on a hidden one. They're bootstrap's,
 * which the rest of the app shows aircraft from, so a change reloads it.
 * A tap opens the aircraft's page (aircraft-info.tsx), with its meters; an admin's + adds one,
 * and touch and hold, or a swipe, hides or shows one.
 */
import { Fragment } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Button, ContextMenu, Form, Host, Section, SwipeActions, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import type { Aircraft } from '@wingbeat/core/api/aircraft';
import { aircraftLabel } from '@wingbeat/core/settings';
import { useAircraftActions } from '@/lib/aircraft-actions';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { EmptyState } from '@/lib/empty-state';
import { Placeholder } from '@/lib/placeholder';
import { useBusy } from '@/lib/use-busy';

export default function AircraftScreen() {
  const router = useRouter();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const { setShown } = useAircraftActions(run);
  if (!bootstrap?.instance) return <Placeholder />;
  const isAdmin = bootstrap.me.role === 'admin';
  const { aircraft } = bootstrap;

  const openPage = (a: Aircraft) => router.push({ pathname: '/settings/aircraft-info', params: { tail: a.tail_number } });
  const shownButton = (a: Aircraft) => (
    <Button label={a.active ? 'Hide' : 'Show'} systemImage={a.active ? 'eye.slash' : 'eye'} onPress={() => setShown(a, !a.active)} />
  );

  const row = (a: Aircraft) => {
    const content = (
      <Button onPress={() => openPage(a)}>
        <DetailRow title={aircraftLabel(a)} trailing={a.active ? undefined : <RowTag text="Hidden" />} />
      </Button>
    );
    if (!isAdmin) return <Fragment key={a.tail_number}>{content}</Fragment>;
    return (
      <SwipeActions key={a.tail_number}>
        <ContextMenu>
          <ContextMenu.Items>
            <Button label="Edit" systemImage="pencil" onPress={() => openPage(a)} />
            {shownButton(a)}
          </ContextMenu.Items>
          <ContextMenu.Trigger>{content}</ContextMenu.Trigger>
        </ContextMenu>
        <SwipeActions.Actions edge="trailing">{shownButton(a)}</SwipeActions.Actions>
      </SwipeActions>
    );
  };

  const add = isAdmin && (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add Aircraft" onPress={() => router.push('/settings/aircraft-info')} />
    </Stack.Toolbar>
  );
  if (aircraft.length === 0) {
    return (
      <>
        {add}
        <EmptyState title="No Aircraft" systemImage="airplane"
          description={isAdmin ? 'Tap + to add one.' : 'An admin adds them.'} />
      </>
    );
  }
  return (
    <>
      {add}
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section footer={<Text>{isAdmin
            ? 'Tap an aircraft for its name and meters. Touch and hold or swipe to hide it from the filters and lists.'
            : 'Tap an aircraft for its meters. Hidden aircraft aren’t offered in the filters and lists.'}</Text>}>
            {aircraft.map(row)}
          </Section>
        </Form>
      </Host>
    </>
  );
}
