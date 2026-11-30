/**
 * Settings → Trackers (under the instance), the web's Trackers page: every tracker not
 * deleted, with its type, aircraft and pilot (core's trackerDetail) and a Paused tag on a
 * paused one. They're bootstrap's, which the rest of the app shows trackers from, so a change
 * reloads it. An admin's tap opens the tracker's page (tracker.tsx) and + adds one; touch and
 * hold, or a swipe, pauses, resumes or deletes one, and touch and hold imports its history
 * (tracker-import.tsx). Everyone else sees the list only, as on the web.
 */
import { Fragment } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Button, ContextMenu, Form, Host, Section, SwipeActions, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import type { Tracker } from '@wingbeat/core/api/trackers';
import { trackerDetail } from '@wingbeat/core/settings';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { EmptyState } from '@/lib/empty-state';
import { Placeholder } from '@/lib/placeholder';
import { useTrackerActions } from '@/lib/tracker-actions';
import { useBusy } from '@/lib/use-busy';

export default function TrackersScreen() {
  const router = useRouter();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const { setActive, remove } = useTrackerActions(run);
  if (!bootstrap?.instance) return <Placeholder />;
  const isAdmin = bootstrap.me.role === 'admin';
  const trackers = bootstrap.trackers.filter((t) => !t.deleted);

  const openPage = (t: Tracker) => router.push({ pathname: '/settings/tracker', params: { id: String(t.id) } });
  const openImport = (t: Tracker) => router.push({ pathname: '/settings/tracker-import', params: { id: String(t.id) } });
  const activeButton = (t: Tracker) => (
    <Button label={t.active ? 'Pause' : 'Resume'} systemImage={t.active ? 'pause' : 'play'} onPress={() => setActive(t, !t.active)} />
  );
  const deleteButton = (t: Tracker) => <Button role="destructive" label="Delete" systemImage="trash" onPress={() => remove(t)} />;

  const row = (t: Tracker) => {
    const detail = (
      <DetailRow title={t.name} detail={trackerDetail(t, bootstrap.pilots)} trailing={t.active ? undefined : <RowTag text="Paused" />} />
    );
    if (!isAdmin) return <Fragment key={t.id}>{detail}</Fragment>;
    return (
      <SwipeActions key={t.id}>
        <ContextMenu>
          <ContextMenu.Items>
            <Button label="Edit" systemImage="pencil" onPress={() => openPage(t)} />
            <Button label="Import History…" systemImage="square.and.arrow.down" onPress={() => openImport(t)} />
            {activeButton(t)}
            {deleteButton(t)}
          </ContextMenu.Items>
          <ContextMenu.Trigger><Button onPress={() => openPage(t)}>{detail}</Button></ContextMenu.Trigger>
        </ContextMenu>
        <SwipeActions.Actions edge="trailing">{deleteButton(t)}{activeButton(t)}</SwipeActions.Actions>
      </SwipeActions>
    );
  };

  const addButton = isAdmin && (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add Tracker" onPress={() => router.push('/settings/tracker')} />
    </Stack.Toolbar>
  );
  if (trackers.length === 0) {
    return (
      <>
        {addButton}
        <EmptyState title="No Trackers" systemImage="antenna.radiowaves.left.and.right"
          description={isAdmin ? 'Tap + to add one. Add aircraft and pilots first, so new flights are assigned automatically.' : 'An admin adds them.'} />
      </>
    );
  }
  return (
    <>
      {addButton}
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section footer={<Text>{isAdmin
            ? 'Tap a tracker to edit it. Touch and hold or swipe to pause it (its feed isn’t fetched until it’s resumed) or delete it (its flights are kept).'
            : 'Each tracker’s feed is fetched for new positions, and its flights are given its aircraft and pilot. An admin changes them.'}</Text>}>
            {trackers.map(row)}
          </Section>
        </Form>
      </Host>
    </>
  );
}
