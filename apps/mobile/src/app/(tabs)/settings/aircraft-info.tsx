/**
 * Settings → Aircraft → an aircraft (params tail), the web's aircraft info panel: its name and
 * whether it's shown, and its Hobbs and tach meters (the recorded reading, the estimate from
 * the flights since, the correction factor). Everyone sees it; an admin renames the aircraft
 * (Save), switches Shown (saved at once), records a reading (meter-reading.tsx) and edits a
 * correction factor. With no tail it's an admin's Add Aircraft form (core's
 * aircraftAddRequest). The maintenance schedule is still the web's. Each change reloads
 * bootstrap, where the app's aircraft come from.
 */
import { useMemo, useState } from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Button, Form, Host, LabeledContent, Section, Text, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { autocorrectionDisabled, disabled, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import { createAircraft, type Aircraft } from '@wingbeat/core/api/aircraft';
import type { ApiClient } from '@wingbeat/core/api/client';
import { correctionFactorInput, estimatedMeter, type Meter } from '@wingbeat/core/maintenance';
import { aircraftAddRequest, aircraftLabel, aircraftNameInput } from '@wingbeat/core/settings';
import { tzShortDate, unixToTzDateStr } from '@wingbeat/core/time';
import { useAccounts } from '@/lib/accounts-context';
import { METER_NAMES, useAircraftActions } from '@/lib/aircraft-actions';
import { useBootstrap } from '@/lib/bootstrap-context';
import { useFlights } from '@/lib/flights-context';
import { Placeholder } from '@/lib/placeholder';
import { stringParam } from '@/lib/route-params';
import { useBusy, type RunAction } from '@/lib/use-busy';

export default function AircraftInfoScreen() {
  const tail = stringParam(useLocalSearchParams<{ tail?: string }>().tail);
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  if (!bootstrap?.instance || !client) return <Placeholder />;
  const isAdmin = bootstrap.me.role === 'admin';
  if (tail == null) {
    return isAdmin ? <NewAircraftForm client={client} /> : <Placeholder text="Only an admin can add aircraft." />;
  }
  const aircraft = bootstrap.aircraft.find((a) => a.tail_number === tail);
  if (!aircraft) return <Placeholder text="This aircraft isn’t on the server any more." />;
  // Mounted once the aircraft is known, so the name field starts with its name.
  return <AircraftForm key={tail} aircraft={aircraft} tz={bootstrap.instance.timezone} isAdmin={isAdmin} />;
}

function NewAircraftForm({ client }: { client: ApiClient }) {
  const router = useRouter();
  const { reload } = useBootstrap();
  const [busy, run] = useBusy();
  const tailField = useNativeState('');
  const nameField = useNativeState('');
  const [tail, setTail] = useState('');
  const [name, setName] = useState('');

  const body = aircraftAddRequest(tail, name);
  const add = () => body && run('Couldn’t add the aircraft', async () => {
    await createAircraft(client, body);
    await reload();
    router.back();
  });

  return (
    <>
      <Stack.Screen options={{ title: 'New Aircraft' }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !body} onPress={add}>Add</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Tail Number" footer={<Text>Stored in capitals.</Text>}>
            <TextField text={tailField} placeholder="N123AB" onTextChange={setTail}
              modifiers={[textInputAutocapitalization('characters'), autocorrectionDisabled()]} />
          </Section>
          <Section title="Name">
            <TextField text={nameField} placeholder="Display name (optional)" onTextChange={setName}
              modifiers={[textInputAutocapitalization('words'), autocorrectionDisabled()]} />
          </Section>
        </Form>
      </Host>
    </>
  );
}

function AircraftForm({ aircraft, tz, isAdmin }: { aircraft: Aircraft; tz: string; isAdmin: boolean }) {
  const [busy, run] = useBusy();
  const { save, setShown } = useAircraftActions(run);
  const { store, generation } = useFlights();
  // Read again whenever the store's flights may have changed (generation).
  const flights = useMemo(() => store?.getAll() ?? [], [store, generation]);
  const field = useNativeState(aircraft.name ?? '');
  const [name, setName] = useState(aircraft.name ?? '');
  const newName = aircraftNameInput(name);

  return (
    <>
      <Stack.Screen options={{ title: aircraftLabel(aircraft) }} />
      {isAdmin && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button variant="done" disabled={busy || newName === aircraft.name}
            onPress={() => save(aircraft, 'Couldn’t rename the aircraft', { name: newName })}>
            Save
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          {isAdmin ? (
            <Section title="Name">
              <TextField text={field} placeholder="Display name (optional)" onTextChange={setName}
                modifiers={[textInputAutocapitalization('words'), autocorrectionDisabled()]} />
            </Section>
          ) : (
            <Section>
              <LabeledContent label="Name"><Text>{aircraft.name || '—'}</Text></LabeledContent>
            </Section>
          )}
          <Section footer={<Text>Hidden aircraft aren’t offered in the filters and lists. Their flights stay.</Text>}>
            {isAdmin
              ? <Toggle label="Shown" isOn={!!aircraft.active} onIsOnChange={(on) => setShown(aircraft, on)} />
              : <LabeledContent label="Shown"><Text>{aircraft.active ? 'Yes' : 'No'}</Text></LabeledContent>}
          </Section>
          {(['hobbs', 'tach'] as const).map((meter) => (
            <MeterSection key={meter} meter={meter} aircraft={aircraft} tz={tz} isAdmin={isAdmin} run={run}
              estimate={estimatedMeter(aircraft[`${meter}_time`], aircraft[`${meter}_recorded_at`],
                aircraft[`${meter}_correction`], aircraft.tail_number, flights)} />
          ))}
        </Form>
      </Host>
    </>
  );
}

/** A meter as the web's timer section shows it, with an admin's Set/Update Reading and correction factor edit. */
function MeterSection({ meter, aircraft, estimate, tz, isAdmin, run }: {
  meter: Meter;
  aircraft: Aircraft;
  estimate: number | null;
  tz: string;
  isAdmin: boolean;
  run: RunAction;
}) {
  const router = useRouter();
  const { save } = useAircraftActions(run);
  const value = aircraft[`${meter}_time`];
  const recordedAt = aircraft[`${meter}_recorded_at`];
  const factor = aircraft[`${meter}_correction`];
  const openReading = () => router.push({ pathname: '/settings/meter-reading', params: { tail: aircraft.tail_number, meter } });

  // The web's inline correction factor field, as an Alert with a text field (iOS only, as
  // this screen's SwiftUI is).
  const editFactor = () => Alert.prompt(`${METER_NAMES[meter]} Correction Factor`, 'Between 0.1 and 3.0.', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Save', onPress: (input?: string) => {
        const cf = correctionFactorInput(input ?? '');
        if (cf === null) Alert.alert('Enter a value between 0.1 and 3.0');
        else save(aircraft, 'Couldn’t save the correction factor', { [`${meter}_correction`]: cf });
      },
    },
  ], 'plain-text', factor.toFixed(3), 'decimal-pad');

  if (value === null || value === undefined) {
    return (
      <Section title={`${METER_NAMES[meter]} Time`}>
        <LabeledContent label="Recorded"><Text>Not recorded</Text></LabeledContent>
        {isAdmin && <Button label={`Set ${METER_NAMES[meter]} Reading`} systemImage="gauge.with.needle" onPress={openReading} />}
      </Section>
    );
  }
  return (
    <Section title={`${METER_NAMES[meter]} Time`}
      footer={<Text>The estimate adds this aircraft’s flight hours since the reading, times the correction factor.</Text>}>
      <LabeledContent label="Recorded">
        <Text>{value.toFixed(1) + ' hr' + (recordedAt ? ' · ' + tzShortDate(unixToTzDateStr(tz, recordedAt)) : '')}</Text>
      </LabeledContent>
      <LabeledContent label="Estimated Now"><Text>{estimate !== null ? '~' + estimate.toFixed(1) + ' hr' : 'N/A'}</Text></LabeledContent>
      {isAdmin
        ? <Button onPress={editFactor}><LabeledContent label="Correction Factor"><Text>{factor.toFixed(3)}</Text></LabeledContent></Button>
        : <LabeledContent label="Correction Factor"><Text>{factor.toFixed(3)}</Text></LabeledContent>}
      {isAdmin && <Button label="Update Reading" systemImage="gauge.with.needle" onPress={openReading} />}
    </Section>
  );
}
