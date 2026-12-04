/**
 * Settings → Aircraft → an aircraft (params tail), the web's aircraft info panel: its name and
 * whether it's shown, its beacon minor (passive matching's test), and its Hobbs and tach meters (the recorded reading, the estimate from
 * the flights since, the correction factor). Everyone sees it; an admin renames the aircraft
 * (Save), switches Shown (saved at once), records a reading (meter-reading.tsx) and edits a
 * correction factor; and its maintenance schedule (each item's status, as on the web), which
 * an admin adds to, edits (maintenance-item.tsx) and deletes from. With no tail it's an admin's
 * Add Aircraft form (core's aircraftAddRequest). Each change reloads bootstrap, where the
 * app's aircraft come from.
 */
import { Fragment, useState } from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Button, Form, HStack, Host, Image, LabeledContent, Section, Text, TextField, Toggle, useNativeState,
} from '@expo/ui/swift-ui';
import { autocorrectionDisabled, disabled, keyboardType, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import { createAircraft, type Aircraft, type AircraftUpdateRequest } from '@wingbeat/core/api/aircraft';
import type { ApiClient } from '@wingbeat/core/api/client';
import type { EffectiveFlight } from '@wingbeat/core/flight-edits';
import {
  CORRECTION_FACTOR_RANGE, correctionFactorInput, correctionFactorRequest, estimatedMeter, maintenanceBadge, maintenanceItemDeleteQuestion,
  maintenanceItemDeleteRequest, maintenanceStatus, maintenanceStatusTone, meterEstimateText, meterHours, METER_NAMES, type MaintenanceItem, type Meter,
} from '@wingbeat/core/maintenance';
import { aircraftLabel } from '@wingbeat/core/format';
import { aircraftAddRequest, aircraftNameInput, beaconMinorInput } from '@wingbeat/core/settings/aircraft';
import { tzShortDate, unixToTzDateStr } from '@wingbeat/core/time';
import { useAccounts } from '@/lib/accounts-context';
import { useAircraftActions } from '@/lib/aircraft-actions';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow } from '@/lib/detail-row';
import { useAllFlights } from '@/lib/flights-context';
import { EditDeleteRow } from '@/lib/menu-row';
import { Placeholder } from '@/lib/placeholder';
import { stringParam } from '@/lib/route-params';
import { NAME_FIELD } from '@/lib/text-fields';
import { useTokens } from '@/lib/theme';
import { confirmDestructive, useBusy, type RunAction } from '@/lib/use-busy';
import { useNow } from '@/lib/use-now';

export default function AircraftInfoScreen() {
  const tail = stringParam(useLocalSearchParams<{ tail?: string }>().tail);
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  if (!bootstrap?.instance || !client) return <Placeholder />;
  const admin = isAdmin(bootstrap);
  if (tail == null) {
    return admin ? <NewAircraftForm client={client} /> : <Placeholder text="Only an admin can add aircraft." />;
  }
  const aircraft = bootstrap.aircraft.find((a) => a.tail_number === tail);
  if (!aircraft) return <Placeholder text="This aircraft isn’t on the server any more." />;
  // Mounted once the aircraft is known, so the name field starts with its name.
  return <AircraftForm key={tail} aircraft={aircraft} tz={bootstrap.instance.timezone} isAdmin={admin} />;
}

function NewAircraftForm({ client }: { client: ApiClient }) {
  const { reload } = useBootstrap();
  const [busy, run, close] = useBusy();
  const tailField = useNativeState('');
  const nameField = useNativeState('');
  const [tail, setTail] = useState('');
  const [name, setName] = useState('');

  const body = aircraftAddRequest(tail, name);
  const add = () => body && run('Couldn’t add the aircraft', async () => {
    await createAircraft(client, body);
    await reload();
    close();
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
              modifiers={NAME_FIELD} />
          </Section>
        </Form>
      </Host>
    </>
  );
}

function AircraftForm({ aircraft, tz, isAdmin }: { aircraft: Aircraft; tz: string; isAdmin: boolean }) {
  const [busy, run] = useBusy();
  const { update, save, setShown } = useAircraftActions(run);
  const flights = useAllFlights();
  const field = useNativeState(aircraft.name ?? '');
  const [name, setName] = useState(aircraft.name ?? '');
  const newName = aircraftNameInput(name);
  const oldMinor = aircraft.beacon_minor ?? null;
  const minorField = useNativeState(oldMinor == null ? '' : String(oldMinor));
  const [minorText, setMinorText] = useState(oldMinor == null ? '' : String(oldMinor));
  const minor = beaconMinorInput(minorText);
  const changes: AircraftUpdateRequest = {
    ...newName !== aircraft.name ? { name: newName } : {},
    ...'minor' in minor && minor.minor !== oldMinor ? { beacon_minor: minor.minor } : {},
  };
  const canSave = !busy && !('error' in minor) && Object.keys(changes).length > 0;

  return (
    <>
      <Stack.Screen options={{ title: aircraftLabel(aircraft) }} />
      {isAdmin && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button variant="done" disabled={!canSave}
            onPress={() => save(aircraft, 'Couldn’t save the aircraft', changes)}>
            Save
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          {isAdmin ? (
            <Section title="Name">
              <TextField text={field} placeholder="Display name (optional)" onTextChange={setName}
                modifiers={NAME_FIELD} />
            </Section>
          ) : (
            <Section>
              <LabeledContent label="Name"><Text>{aircraft.name || '—'}</Text></LabeledContent>
            </Section>
          )}
          {isAdmin ? (
            <Section title="Beacon Minor"
              footer={<Text>{'error' in minor ? minor.error : 'Its iBeacon’s minor. The UUID and major are in General. Being tested: nothing uses it yet.'}</Text>}>
              <TextField text={minorField} placeholder="None" onTextChange={setMinorText}
                modifiers={[keyboardType('ascii-capable-number-pad')]} />
            </Section>
          ) : oldMinor != null && (
            <Section>
              <LabeledContent label="Beacon minor"><Text>{String(oldMinor)}</Text></LabeledContent>
            </Section>
          )}
          <Section footer={<Text>Hidden aircraft aren’t offered in the filters and lists. Their flights stay.</Text>}>
            {isAdmin
              ? <Toggle label="Shown" isOn={!!aircraft.active} onIsOnChange={(on) => setShown(aircraft, on)} />
              : <LabeledContent label="Shown"><Text>{aircraft.active ? 'Yes' : 'No'}</Text></LabeledContent>}
          </Section>
          {(['hobbs', 'tach'] as const).map((meter) => (
            <MeterSection key={meter} meter={meter} aircraft={aircraft} flights={flights} tz={tz}
              onSave={isAdmin ? save : null} />
          ))}
          <ScheduleSection aircraft={aircraft} flights={flights} tz={tz} run={run} onUpdate={isAdmin ? update : null} />
        </Form>
      </Host>
    </>
  );
}

/**
 * A meter as the web's timer section shows it, with an admin's (onSave) Set/Update Reading and
 * correction factor edit. flights is null until the flight store is read, when there's no estimate yet.
 */
function MeterSection({ meter, aircraft, flights, tz, onSave }: {
  meter: Meter;
  aircraft: Aircraft;
  flights: EffectiveFlight[] | null;
  tz: string;
  onSave: ReturnType<typeof useAircraftActions>['save'] | null;
}) {
  const router = useRouter();
  const value = aircraft[`${meter}_time`];
  const recordedAt = aircraft[`${meter}_recorded_at`];
  const factor = aircraft[`${meter}_correction`];
  const estimate = flights && estimatedMeter(value, recordedAt, factor, aircraft.tail_number, flights);
  const openReading = () => router.push({ pathname: '/settings/meter-reading', params: { tail: aircraft.tail_number, meter } });

  // The web's inline correction factor field, as an Alert with a text field (iOS only, as
  // this screen's SwiftUI is).
  const editFactor = () => Alert.prompt(`${METER_NAMES[meter]} Correction Factor`, CORRECTION_FACTOR_RANGE + '.', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Save', onPress: (input?: string) => {
        const cf = correctionFactorInput(input ?? '');
        if (cf === null) Alert.alert(CORRECTION_FACTOR_RANGE);
        else onSave?.(aircraft, 'Couldn’t save the correction factor', correctionFactorRequest(meter, cf));
      },
    },
  ], 'plain-text', factor.toFixed(3), 'decimal-pad');

  if (value == null) {
    return (
      <Section title={`${METER_NAMES[meter]} Time`}>
        <LabeledContent label="Recorded"><Text>Not recorded</Text></LabeledContent>
        {onSave && <Button label={`Set ${METER_NAMES[meter]} Reading`} systemImage="gauge.with.needle" onPress={openReading} />}
      </Section>
    );
  }
  return (
    <Section title={`${METER_NAMES[meter]} Time`}
      footer={<Text>The estimate adds this aircraft’s flight hours since the reading, times the correction factor.</Text>}>
      <LabeledContent label="Recorded">
        <Text>{meterHours(value) + (recordedAt ? ' · ' + tzShortDate(unixToTzDateStr(tz, recordedAt)) : '')}</Text>
      </LabeledContent>
      <LabeledContent label="Estimated Now"><Text>{flights ? meterEstimateText(estimate) : '…'}</Text></LabeledContent>
      {onSave
        ? <Button onPress={editFactor}><LabeledContent label="Correction Factor"><Text>{factor.toFixed(3)}</Text></LabeledContent></Button>
        : <LabeledContent label="Correction Factor"><Text>{factor.toFixed(3)}</Text></LabeledContent>}
      {onSave && <Button label="Update Reading" systemImage="gauge.with.needle" onPress={openReading} />}
    </Section>
  );
}

/**
 * The maintenance schedule: each item's status dot, name, kind and due status. A recorded
 * meter's items show "…" until the flights are read, since their estimate needs them. An
 * admin (onUpdate) taps an item to edit it, touches and holds or swipes to delete it, and
 * adds one at the end.
 */
function ScheduleSection({ aircraft, flights, tz, run, onUpdate }: {
  aircraft: Aircraft;
  flights: EffectiveFlight[] | null;
  tz: string;
  run: RunAction;
  onUpdate: ReturnType<typeof useAircraftActions>['update'] | null;
}) {
  const router = useRouter();
  const t = useTokens();
  const now = useNow(60_000);
  const items = aircraft.maintenance_schedule ?? [];
  const recorded = (meter: Meter) => aircraft[`${meter}_time`] != null;
  const estimate = (meter: Meter) => (recorded(meter) && flights
    ? estimatedMeter(aircraft[`${meter}_time`], aircraft[`${meter}_recorded_at`], aircraft[`${meter}_correction`], aircraft.tail_number, flights)
    : null);
  const estHobbs = estimate('hobbs');
  const estTach = estimate('tach');
  const open = (id?: string) => router.push({ pathname: '/settings/maintenance-item', params: { tail: aircraft.tail_number, id } });

  const row = (item: MaintenanceItem) => {
    const known = item.schedule_type === 'calendar' || flights || !recorded(item.schedule_type);
    const status = known ? maintenanceStatus(tz, now, item, estHobbs, estTach) : null;
    const content = (
      <HStack spacing={10}>
        <Image systemName="circle.fill" size={10} color={t[maintenanceStatusTone(status?.status ?? 'timer_not_recorded')]} />
        <DetailRow title={item.name} detail={maintenanceBadge(item.schedule_type) + ' · ' + (status?.due_label ?? '…')} />
      </HStack>
    );
    if (!onUpdate) return <Fragment key={item.id}>{content}</Fragment>;
    const remove = () => confirmDestructive(run, 'Delete Maintenance Item?', maintenanceItemDeleteQuestion(item), 'Delete',
      'Couldn’t delete the maintenance item', () => onUpdate(aircraft, maintenanceItemDeleteRequest(aircraft.maintenance_schedule, item.id)));
    return <EditDeleteRow key={item.id} onOpen={() => open(item.id)} onDelete={remove}>{content}</EditDeleteRow>;
  };

  return (
    <Section title="Maintenance Schedule">
      {items.length ? items.map(row) : <DetailRow title="No maintenance items added." />}
      {onUpdate && <Button label="Add Maintenance Item" systemImage="plus" onPress={() => open()} />}
    </Section>
  );
}
