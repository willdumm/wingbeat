/**
 * Settings → Trackers → a tracker (params id): an admin's page for the web's tracker edit
 * form. The name, feed URL, access code and assignments save with Save (core's
 * trackerUpdateRequest, as the web's), after which an assignment it added is offered to the
 * tracker's flights that have none; Active saves as it's switched, as the web's Pause/Resume.
 * Each change reloads bootstrap, where the app's trackers come from.
 */
import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Button, Form, Host, LabeledContent, Section, SecureField, Text, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { autocorrectionDisabled, disabled, keyboardType, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import type { Aircraft } from '@wingbeat/core/api/aircraft';
import type { Pilot } from '@wingbeat/core/api/pilots';
import type { Tracker } from '@wingbeat/core/api/trackers';
import { aircraftLabel, trackerAssignable, trackerUpdateRequest } from '@wingbeat/core/settings';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { Placeholder } from '@/lib/placeholder';
import { useIntParam } from '@/lib/route-params';
import { useTrackerActions } from '@/lib/tracker-actions';
import { useBusy } from '@/lib/use-busy';

/** The web's tracker type names. */
const TYPE_NAMES: Record<string, string> = { inreach: 'InReach' };

/** The web's "How to get this URL" steps, for an InReach feed. */
const INREACH_HELP = 'On explore.garmin.com, open MapShare and make sure it’s on. Under Feeds, copy the Raw KML Data link ' +
  '(https://share.garmin.com/Feed/Share/yourname). The access code is in MapShare Settings, if one is set.';

export default function TrackerScreen() {
  const id = useIntParam('id');
  const { bootstrap } = useBootstrap();
  if (!bootstrap) return <Placeholder />;
  if (bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can edit trackers." />;
  const tracker = bootstrap.trackers.find((t) => t.id === id && !t.deleted);
  if (!tracker) return <Placeholder text="This tracker isn’t on the server any more." />;
  // Mounted once the tracker is known, so the fields start with its values.
  return <TrackerForm key={tracker.id} tracker={tracker} aircraft={bootstrap.aircraft} pilots={bootstrap.pilots} />;
}

function TrackerForm({ tracker, aircraft, pilots }: { tracker: Tracker; aircraft: Aircraft[]; pilots: Pilot[] }) {
  const router = useRouter();
  const [busy, run] = useBusy();
  const { setActive, remove, save } = useTrackerActions(run);
  const nameField = useNativeState(tracker.name);
  const urlField = useNativeState(tracker.source_url ?? '');
  const [name, setName] = useState(tracker.name);
  const [sourceUrl, setSourceUrl] = useState(tracker.source_url ?? '');
  const [accessCode, setAccessCode] = useState('');
  const [assignedAircraft, setAssignedAircraft] = useState(tracker.assigned_aircraft);
  const [assignedPilot, setAssignedPilot] = useState(tracker.assigned_pilot);

  const assignable = trackerAssignable(aircraft, pilots, tracker);
  const body = trackerUpdateRequest({
    name, sourceUrl, accessCode,
    aircraft: assignable.aircraft.length ? assignedAircraft : undefined,
    pilot: assignable.pilots.length ? assignedPilot : undefined,
  });
  const changed = !!body && (body.name !== tracker.name || body.source_url !== tracker.source_url || !!accessCode ||
    assignedAircraft !== tracker.assigned_aircraft || assignedPilot !== tracker.assigned_pilot);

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
          <Section title="Name">
            <TextField text={nameField} placeholder="Display name" onTextChange={setName}
              modifiers={[textInputAutocapitalization('words'), autocorrectionDisabled()]} />
          </Section>
          <Section title="MapShare URL" footer={<Text>{tracker.type === 'inreach' ? INREACH_HELP : ''}</Text>}>
            <LabeledContent label="Type"><Text>{TYPE_NAMES[tracker.type] ?? tracker.type}</Text></LabeledContent>
            <TextField text={urlField} placeholder="https://share.garmin.com/Feed/Share/…" onTextChange={setSourceUrl}
              modifiers={[keyboardType('url'), textInputAutocapitalization('never'), autocorrectionDisabled()]} />
          </Section>
          {tracker.type === 'inreach' && (
            <Section title="Access Code" footer={<Text>Leave it blank to keep the saved one.</Text>}>
              <SecureField placeholder="Unchanged" onTextChange={setAccessCode} />
            </Section>
          )}
          {(assignable.aircraft.length > 0 || assignable.pilots.length > 0) && (
            <Section title="Assigned To" footer={<Text>New flights from this tracker get its aircraft and pilot.</Text>}>
              {assignable.aircraft.length > 0 && (
                <ChoicePicker label="Aircraft" value={assignedAircraft} onChange={setAssignedAircraft}
                  choices={[{ value: null, label: 'No Aircraft' }, ...assignable.aircraft.map((a) => ({ value: a.tail_number, label: aircraftLabel(a) }))]} />
              )}
              {assignable.pilots.length > 0 && (
                <ChoicePicker label="Pilot" value={assignedPilot} onChange={setAssignedPilot}
                  choices={[{ value: null, label: 'No Pilot' }, ...assignable.pilots.map((p) => ({ value: p.id, label: p.name }))]} />
              )}
            </Section>
          )}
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
