/**
 * Settings → General: an admin's page for the web's General page, the instance's name,
 * timezone and default map view. Save sends them as the web's does (core's
 * generalSettingsRequest, which says why it can't in the footer), asking first when a new
 * timezone would move the duty log's records (timezoneChangeWarning), and reloads bootstrap,
 * where the app's copy of them comes from. The web's "Set from map" has no equivalent here.
 */
import { useState } from 'react';
import { Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { Form, Host, LabeledContent, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { autocorrectionDisabled, disabled, keyboardType, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import type { InstanceSettings } from '@wingbeat/core/api/bootstrap';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getDutyRecordCounts, patchSettings } from '@wingbeat/core/api/settings';
import {
  generalSettingsProblem, generalSettingsRequest, timezoneChangeWarning, type GeneralFields, type GeneralSettingsRequest,
} from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { Placeholder } from '@/lib/placeholder';
import { TIMEZONES } from '@/lib/timezones';
import { useBusy } from '@/lib/use-busy';

export default function GeneralScreen() {
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can change these settings." />;
  return <GeneralForm client={client} instance={bootstrap.instance} />;
}

/** A coordinate or zoom field: its label, and its text and setter. */
function NumberField({ label, initial, onChange }: { label: string; initial: string; onChange: (text: string) => void }) {
  const field = useNativeState(initial);
  return (
    <LabeledContent label={label}>
      {/* Not decimal-pad, which has no minus sign. */}
      <TextField text={field} placeholder={label} onTextChange={onChange} modifiers={[keyboardType('numbers-and-punctuation')]} />
    </LabeledContent>
  );
}

function GeneralForm({ client, instance }: { client: ApiClient; instance: InstanceSettings }) {
  const router = useRouter();
  const { reload } = useBootstrap();
  const [busy, run] = useBusy();
  const nameField = useNativeState(instance.app_name);
  const [fields, setFields] = useState<GeneralFields>({
    name: instance.app_name,
    timezone: instance.timezone,
    lat: String(instance.map_default_lat),
    lng: String(instance.map_default_lng),
    zoom: String(instance.map_default_zoom),
  });
  const set = (change: Partial<GeneralFields>) => setFields((f) => ({ ...f, ...change }));

  const body = generalSettingsRequest(fields);
  const changed = !!body && (body.app_name !== instance.app_name || body.timezone !== instance.timezone ||
    body.map_default_lat !== instance.map_default_lat || body.map_default_lng !== instance.map_default_lng ||
    body.map_default_zoom !== instance.map_default_zoom);

  const send = (b: GeneralSettingsRequest) => run('Couldn’t save the settings', async () => {
    await patchSettings(client, b);
    await reload();
    router.back();
  });
  // The duty log's dates and times are stored in the operator's timezone, so a new one re-reads
  // them: ask first when there are any, as the web does.
  const save = () => body && run('Couldn’t save the settings', async () => {
    const ask = body.timezone !== instance.timezone &&
      timezoneChangeWarning(instance.timezone, body.timezone, await getDutyRecordCounts(client));
    if (!ask) { await send(body); return; }
    Alert.alert('Change the Timezone?', ask, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Change', style: 'destructive', onPress: () => send(body) },
    ]);
  });

  const problem = generalSettingsProblem(fields);
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !changed} onPress={save}>Save</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Name">
            <TextField text={nameField} placeholder="Name" onTextChange={(name) => set({ name })}
              modifiers={[textInputAutocapitalization('words'), autocorrectionDisabled()]} />
          </Section>
          <Section title="Timezone" footer={<Text>The operator’s timezone: every date and time is read in it, the duty log’s too.</Text>}>
            <TimezonePicker value={fields.timezone} onChange={(timezone) => set({ timezone })} />
          </Section>
          <Section title="Default Map View" footer={<Text>{problem ?? 'Where the map starts for everyone, before any flights are shown.'}</Text>}>
            <NumberField label="Latitude" initial={fields.lat} onChange={(lat) => set({ lat })} />
            <NumberField label="Longitude" initial={fields.lng} onChange={(lng) => set({ lng })} />
            <NumberField label="Zoom" initial={fields.zoom} onChange={(zoom) => set({ zoom })} />
          </Section>
        </Form>
      </Host>
    </>
  );
}

/** "America/Argentina/Buenos_Aires" → ["America", "Argentina/Buenos_Aires"]; a zone with no region is its own. */
const zoneParts = (tz: string): [string, string] => {
  const i = tz.indexOf('/');
  return i < 0 ? [tz, ''] : [tz.slice(0, i), tz.slice(i + 1)];
};
const partLabel = (part: string) => part.replace(/_/g, ' ').replace(/\//g, ' / ');

/**
 * A timezone, picked as its region and then its city (one menu of 400-odd would be a long
 * scroll). The current one is offered even when the list doesn't have it (an alias, say).
 */
function TimezonePicker({ value, onChange }: { value: string; onChange: (tz: string) => void }) {
  const zones = TIMEZONES.includes(value) ? TIMEZONES : [...TIMEZONES, value];
  const [region] = zoneParts(value);
  const regions = [...new Set(zones.map((z) => zoneParts(z)[0]))].sort();
  const cities = zones.filter((z) => zoneParts(z)[0] === region);
  return (
    <>
      <ChoicePicker label="Region" value={region} choices={regions.map((r) => ({ value: r, label: partLabel(r) }))}
        onChange={(r) => { if (r !== region) onChange(zones.find((z) => zoneParts(z)[0] === r)!); }} />
      {zoneParts(value)[1] !== '' && (
        <ChoicePicker label="City" value={value} choices={cities.map((z) => ({ value: z, label: partLabel(zoneParts(z)[1]) }))}
          onChange={onChange} />
      )}
    </>
  );
}
