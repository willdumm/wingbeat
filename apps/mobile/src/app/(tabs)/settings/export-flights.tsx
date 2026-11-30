/**
 * Settings → Export Flights (a modal), the web's Export flights form: CSV or JSON of the
 * completed flights, as the flight store has them (corrections applied, every tracker's),
 * from and through optional operator dates. Export builds core's flightExportFile, which also
 * says why there's no file (dates out of order, no flights in the range), and hands it to the
 * share sheet, where the web downloads it.
 */
import { useState } from 'react';
import { Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { DatePicker, Form, Host, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { FLIGHT_EXPORT_FORM_HINT, flightExportFile } from '@wingbeat/core/flight-export';
import { unixToTzDateStr } from '@wingbeat/core/time';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { dateOfDayKey, dayKeyOfDate } from '@/lib/date-pickers';
import { completedFlights } from '@/lib/duty';
import { useFlights } from '@/lib/flights-context';
import { Placeholder } from '@/lib/placeholder';
import { useBusy } from '@/lib/use-busy';

type Format = 'csv' | 'json';
const FORMATS: { value: Format; label: string }[] = [{ value: 'csv', label: 'CSV' }, { value: 'json', label: 'JSON' }];
// The share sheet's type for each format.
const UTIS: Record<Format, string> = { csv: 'public.comma-separated-values-text', json: 'public.json' };

export default function ExportFlightsScreen() {
  const router = useRouter();
  const { bootstrap } = useBootstrap();
  const { store } = useFlights();
  const [busy, run] = useBusy();
  const [format, setFormat] = useState<Format>('csv');
  // Operator dates; null for no bound.
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);

  const cancel = (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
  if (!bootstrap?.instance || !store) return <>{cancel}<Placeholder /></>;
  const tz = bootstrap.instance.timezone;
  const today = () => unixToTzDateStr(tz, Math.floor(Date.now() / 1000));

  const exportFile = () => {
    const now = Math.floor(Date.now() / 1000);
    const file = flightExportFile(tz, now, completedFlights(store), format,
      { from, to, trackers: bootstrap.trackers, aircraft: bootstrap.aircraft });
    if (typeof file === 'string') { Alert.alert('Nothing to Export', file); return; }
    run('Couldn’t export the flights', async () => {
      const saved = new File(Paths.cache, file.name);
      saved.create({ overwrite: true });
      await saved.write(file.text);
      await Sharing.shareAsync(saved.uri, { mimeType: file.type, UTI: UTIS[format], dialogTitle: file.name });
      router.back();
    });
  };

  const dateRow = (title: string, value: string | null, set: (v: string | null) => void) => (
    <>
      <Toggle label={title} isOn={value != null} onIsOnChange={(on) => set(on ? today() : null)} />
      {value != null && (
        <DatePicker title={title === 'From' ? 'First Day' : 'Last Day'} selection={dateOfDayKey(value)} displayedComponents={['date']}
          onDateChange={(d) => set(dayKeyOfDate(d))} />
      )}
    </>
  );

  return (
    <>
      {cancel}
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={exportFile}>Export</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section>
            <ChoicePicker label="Format" style="segmented" choices={FORMATS} value={format} onChange={setFormat} />
          </Section>
          <Section footer={<Text>{FLIGHT_EXPORT_FORM_HINT + ' Without a From or To date, it starts at the first flight or runs through the last.'}</Text>}>
            {dateRow('From', from, setFrom)}
            {dateRow('To', to, setTo)}
          </Section>
        </Form>
      </Host>
    </>
  );
}
