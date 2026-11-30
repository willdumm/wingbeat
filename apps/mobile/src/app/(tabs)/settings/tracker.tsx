/**
 * Settings → Trackers → a tracker (params id), or a new one (no id): an admin's page for the
 * web's tracker edit form and Add tracker. The name, feed URL, access code and assignments
 * save with Save (core's trackerUpdateRequest, as the web's), after which an assignment it
 * added is offered to the tracker's flights that have none; Active saves as it's switched, as
 * the web's Pause/Resume, and Import History opens tracker-import.tsx. A new one is added with
 * Add (trackerCreateRequest, asking first when an assignment is left at none, as the web's), and
 * Test Feed checks its feed before then.
 * Each change reloads bootstrap, where the app's trackers come from.
 */
import { useState, type ReactNode } from 'react';
import { Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { Button, Form, Host, LabeledContent, Section, SecureField, Text, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { autocorrectionDisabled, disabled, keyboardType, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import type { Aircraft } from '@wingbeat/core/api/aircraft';
import type { ApiClient } from '@wingbeat/core/api/client';
import type { Pilot } from '@wingbeat/core/api/pilots';
import { createTracker, testTrackerFeed, type Tracker } from '@wingbeat/core/api/trackers';
import {
  aircraftLabel, TEST_FEED_CHECKING, TEST_FEED_NO_URL, testFeedError, testFeedRequest, testFeedResult, trackerAssignable,
  trackerCreateQuestion, trackerCreateRequest, trackerUpdateRequest, type TrackerFields,
} from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { Placeholder } from '@/lib/placeholder';
import { useIntParam } from '@/lib/route-params';
import { useTrackerActions } from '@/lib/tracker-actions';
import { useBusy } from '@/lib/use-busy';

/** The web's tracker types; the add form's is the only one. */
const TYPE_NAMES: Record<string, string> = { inreach: 'InReach' };
const NEW_TYPE = 'inreach';

/** The web's "How to get this URL" steps, for an InReach feed. */
const INREACH_HELP = 'On explore.garmin.com, open MapShare and make sure it’s on. Under Feeds, copy the Raw KML Data link ' +
  '(https://share.garmin.com/Feed/Share/yourname). The access code is in MapShare Settings, if one is set.';

export default function TrackerScreen() {
  const id = useIntParam('id');
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can edit trackers." />;
  const { aircraft, pilots } = bootstrap;
  if (id == null) return <NewTrackerForm client={client} aircraft={aircraft} pilots={pilots} tz={bootstrap.instance.timezone} />;
  const tracker = bootstrap.trackers.find((t) => t.id === id && !t.deleted);
  if (!tracker) return <Placeholder text="This tracker isn’t on the server any more." />;
  // Mounted once the tracker is known, so the fields start with its values.
  return <TrackerForm key={tracker.id} tracker={tracker} aircraft={aircraft} pilots={pilots} />;
}

/** A tracker form's fields' state, starting from tracker's (null: empty, for the add form). */
function useTrackerFields(tracker: Tracker | null, aircraft: Aircraft[], pilots: Pilot[]) {
  const nameField = useNativeState(tracker?.name ?? '');
  const urlField = useNativeState(tracker?.source_url ?? '');
  const [name, setName] = useState(tracker?.name ?? '');
  const [sourceUrl, setSourceUrl] = useState(tracker?.source_url ?? '');
  const [accessCode, setAccessCode] = useState('');
  const [assignedAircraft, setAssignedAircraft] = useState(tracker?.assigned_aircraft ?? null);
  const [assignedPilot, setAssignedPilot] = useState(tracker?.assigned_pilot ?? null);
  const assignable = trackerAssignable(aircraft, pilots, tracker);
  const fields: TrackerFields = {
    name, sourceUrl, accessCode,
    aircraft: assignable.aircraft.length ? assignedAircraft : undefined,
    pilot: assignable.pilots.length ? assignedPilot : undefined,
  };
  return {
    fields, assignable, nameField, urlField,
    set: { setName, setSourceUrl, setAccessCode, setAssignedAircraft, setAssignedPilot },
    values: { assignedAircraft, assignedPilot },
  };
}
type TrackerFieldsState = ReturnType<typeof useTrackerFields>;

/** The form's name, feed and access code sections, and its Assigned To when it offers one. */
function TrackerFieldSections({ type, state, editing, children }: {
  type: string;
  state: TrackerFieldsState;
  editing: boolean;
  /** Under the feed URL: the add form's Test Feed. */
  children?: ReactNode;
}) {
  const { assignable, set, values, nameField, urlField } = state;
  return (
    <>
      <Section title="Name">
        <TextField text={nameField} placeholder="Display name" onTextChange={set.setName}
          modifiers={[textInputAutocapitalization('words'), autocorrectionDisabled()]} />
      </Section>
      <Section title="MapShare URL" footer={<Text>{type === 'inreach' ? INREACH_HELP : ''}</Text>}>
        <LabeledContent label="Type"><Text>{TYPE_NAMES[type] ?? type}</Text></LabeledContent>
        <TextField text={urlField} placeholder="https://share.garmin.com/Feed/Share/…" onTextChange={set.setSourceUrl}
          modifiers={[keyboardType('url'), textInputAutocapitalization('never'), autocorrectionDisabled()]} />
        {children}
      </Section>
      {type === 'inreach' && (
        <Section title="Access Code" footer={<Text>{editing ? 'Leave it blank to keep the saved one.' : 'Leave it blank if the MapShare page has none.'}</Text>}>
          <SecureField placeholder={editing ? 'Unchanged' : 'Optional'} onTextChange={set.setAccessCode} />
        </Section>
      )}
      {(assignable.aircraft.length > 0 || assignable.pilots.length > 0) && (
        <Section title="Assigned To" footer={<Text>New flights from this tracker get its aircraft and pilot.</Text>}>
          {assignable.aircraft.length > 0 && (
            <ChoicePicker label="Aircraft" value={values.assignedAircraft} onChange={set.setAssignedAircraft}
              choices={[{ value: null, label: 'No Aircraft' }, ...assignable.aircraft.map((a) => ({ value: a.tail_number, label: aircraftLabel(a) }))]} />
          )}
          {assignable.pilots.length > 0 && (
            <ChoicePicker label="Pilot" value={values.assignedPilot} onChange={set.setAssignedPilot}
              choices={[{ value: null, label: 'No Pilot' }, ...assignable.pilots.map((p) => ({ value: p.id, label: p.name }))]} />
          )}
        </Section>
      )}
    </>
  );
}

function TrackerForm({ tracker, aircraft, pilots }: { tracker: Tracker; aircraft: Aircraft[]; pilots: Pilot[] }) {
  const router = useRouter();
  const [busy, run] = useBusy();
  const { setActive, remove, save } = useTrackerActions(run);
  const state = useTrackerFields(tracker, aircraft, pilots);
  const { fields, values } = state;

  const body = trackerUpdateRequest(fields);
  const changed = !!body && (body.name !== tracker.name || body.source_url !== tracker.source_url || !!fields.accessCode ||
    values.assignedAircraft !== tracker.assigned_aircraft || values.assignedPilot !== tracker.assigned_pilot);

  return (
    <>
      <Stack.Screen options={{ title: tracker.name }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !changed} onPress={() => body && save(tracker, body, () => router.back())}>
          Save
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <TrackerFieldSections type={tracker.type} state={state} editing />
          <Section footer={<Text>Fetches the feed’s older positions and builds flights from them.</Text>}>
            <Button label="Import History…" systemImage="square.and.arrow.down"
              onPress={() => router.push({ pathname: '/settings/tracker-import', params: { id: String(tracker.id) } })} />
          </Section>
          <Section footer={<Text>A paused tracker’s feed isn’t fetched until it’s resumed. Its flights are kept.</Text>}>
            <Toggle label="Active" isOn={!!tracker.active} onIsOnChange={(on) => setActive(tracker, on)} />
          </Section>
          <Section footer={<Text>A deleted tracker is hidden; its flights are kept.</Text>}>
            <Button role="destructive" label="Delete Tracker" onPress={() => remove(tracker, () => router.back())} />
          </Section>
        </Form>
      </Host>
    </>
  );
}

function NewTrackerForm({ client, aircraft, pilots, tz }: { client: ApiClient; aircraft: Aircraft[]; pilots: Pilot[]; tz: string }) {
  const router = useRouter();
  const { reload } = useBootstrap();
  const [busy, run] = useBusy();
  const state = useTrackerFields(null, aircraft, pilots);
  const [test, setTest] = useState<{ status: string; feed: string } | null>(null);
  const [testing, setTesting] = useState(false);
  // A test's answer is for the URL and access code it checked, so it's hidden once they change.
  const feed = state.fields.sourceUrl + '\n' + state.fields.accessCode;
  const testStatus = test?.feed === feed ? test.status : '';

  const body = trackerCreateRequest(NEW_TYPE, state.fields);
  const create = () => body && run('Couldn’t add the tracker', async () => {
    await createTracker(client, body);
    await reload();
    router.back();
  });
  // Polling starts right away and stamps positions with the assignment, so ask first, as the web does.
  const add = () => {
    const question = body && trackerCreateQuestion(body, state.assignable);
    if (!question) return create();
    Alert.alert('No Assignment', question, [{ text: 'Cancel', style: 'cancel' }, { text: 'Add Anyway', onPress: create }]);
  };

  const testFeed = async () => {
    const show = (status: string) => setTest({ status, feed });
    const req = testFeedRequest(state.fields);
    if (!req) { show(TEST_FEED_NO_URL); return; }
    setTesting(true);
    show(TEST_FEED_CHECKING);
    try {
      show(testFeedResult(tz, await testTrackerFeed(client, req)));
    } catch (err) {
      show(testFeedError(err));
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'New Tracker' }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || testing || !body} onPress={add}>Add</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <TrackerFieldSections type={NEW_TYPE} state={state} editing={false}>
            <Button label="Test Feed" systemImage="antenna.radiowaves.left.and.right" modifiers={[disabled(testing)]} onPress={testFeed} />
            {!!testStatus && <Text>{testStatus}</Text>}
          </TrackerFieldSections>
        </Form>
      </Host>
    </>
  );
}
