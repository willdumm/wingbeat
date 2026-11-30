/**
 * Settings → Aircraft → an aircraft → Set or Update Reading (params tail, meter: hobbs or tach),
 * an admin's form for the web's reading fields: the reading (core's meterReadingInput) and when
 * it was taken, in the operator's timezone (now to start). As on the web, a reading after at
 * least 2 flight hours since the last one proposes a correction factor (core's
 * correctionProposal), which the admin takes or keeps before it saves.
 */
import { useMemo, useState } from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { DatePicker, Form, Host, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { disabled, keyboardType } from '@expo/ui/swift-ui/modifiers';
import { updateAircraft, type Aircraft } from '@wingbeat/core/api/aircraft';
import type { ApiClient } from '@wingbeat/core/api/client';
import { correctionProposal, meterReadingInput, meterReadingRequest, type Meter } from '@wingbeat/core/maintenance';
import { tzLocalToEpoch, unixToTzDateStr, unixToTzTime } from '@wingbeat/core/time';
import { useAccounts } from '@/lib/accounts-context';
import { METER_NAMES } from '@/lib/aircraft-actions';
import { useBootstrap } from '@/lib/bootstrap-context';
import { dateOfDayKey, dateOfTime, dayKeyOfDate, timeOfDate } from '@/lib/date-pickers';
import { useFlights } from '@/lib/flights-context';
import { Placeholder } from '@/lib/placeholder';
import { stringParam } from '@/lib/route-params';
import { useBusy } from '@/lib/use-busy';

const isMeter = (v: string | null): v is Meter => v === 'hobbs' || v === 'tach';

export default function MeterReadingScreen() {
  const params = useLocalSearchParams<{ tail?: string; meter?: string }>();
  const tail = stringParam(params.tail);
  const meter = stringParam(params.meter);
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can record a reading." />;
  const aircraft = bootstrap.aircraft.find((a) => a.tail_number === tail);
  if (!aircraft || !isMeter(meter)) return <Placeholder text="This aircraft isn’t on the server any more." />;
  return <ReadingForm client={client} aircraft={aircraft} meter={meter} tz={bootstrap.instance.timezone} />;
}

function ReadingForm({ client, aircraft, meter, tz }: { client: ApiClient; aircraft: Aircraft; meter: Meter; tz: string }) {
  const router = useRouter();
  const { reload } = useBootstrap();
  const { store, generation } = useFlights();
  const [busy, run] = useBusy();
  const field = useNativeState('');
  const [text, setText] = useState('');
  const [taken, setTaken] = useState(() => {
    const now = Math.floor(Date.now() / 1000);
    return { date: unixToTzDateStr(tz, now), time: unixToTzTime(tz, now) };
  });
  // Read again whenever the store's flights may have changed (generation).
  const flights = useMemo(() => store?.getAll() ?? [], [store, generation]);

  const name = METER_NAMES[meter];
  const recorded = aircraft[`${meter}_time`];
  const value = meterReadingInput(text);

  const send = (reading: number, recordedAt: number, correction?: number) => run('Couldn’t save the reading', async () => {
    await updateAircraft(client, aircraft.tail_number, meterReadingRequest(meter, reading, recordedAt, correction));
    await reload();
    router.back();
  });

  const save = () => {
    if (value === null) return;
    const recordedAt = tzLocalToEpoch(tz, taken.date, taken.time);
    const proposal = correctionProposal(recorded, aircraft[`${meter}_recorded_at`], value, aircraft.tail_number, flights);
    if (!proposal) {
      send(value, recordedAt);
      return;
    }
    const current = aircraft[`${meter}_correction`];
    Alert.alert(
      proposal.unusual ? 'Unusual Correction Factor' : 'Update the Correction Factor?',
      `Based on your meter readings over the past ${proposal.flightHours.toFixed(1)} flight hours, the estimated correction factor for ` +
        `${name.toLowerCase()} is ${proposal.factor.toFixed(3)} (currently ${current.toFixed(3)}). Update the correction factor?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: `Keep ${current.toFixed(3)}`, onPress: () => send(value, recordedAt) },
        { text: `Update to ${proposal.factor.toFixed(3)}`, onPress: () => send(value, recordedAt, proposal.factor) },
      ],
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: `${name} Reading` }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || value === null} onPress={save}>Save</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Reading"
            footer={recorded !== null && recorded !== undefined ? <Text>{`The last reading was ${recorded.toFixed(1)} hr.`}</Text> : undefined}>
            <TextField text={field} placeholder={`${name} reading (e.g. 1234.7)`} onTextChange={setText}
              modifiers={[keyboardType('decimal-pad')]} />
          </Section>
          <Section title="Taken At" footer={<Text>{`In the operator’s timezone (${tz}).`}</Text>}>
            <DatePicker title="Date" selection={dateOfDayKey(taken.date)} displayedComponents={['date']}
              onDateChange={(d) => setTaken((t) => ({ ...t, date: dayKeyOfDate(d) }))} />
            <DatePicker title="Time" selection={dateOfTime(taken.time)} displayedComponents={['hourAndMinute']}
              onDateChange={(d) => setTaken((t) => ({ ...t, time: timeOfDate(d) }))} />
          </Section>
        </Form>
      </Host>
    </>
  );
}
