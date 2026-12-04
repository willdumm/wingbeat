/**
 * Settings → General: an admin's page for the instance's name, timezone and default map view,
 * as the web's General page. Save sends them as the web's does (core's generalSettingsRequest;
 * generalSettingsProblem's reason it can't is the footer of the section it's about), asking
 * first when a new timezone would move the duty log's records (timezoneChangeWarning), and
 * reloads bootstrap, where the app's copy of them comes from. Set from Map (map-view.tsx) fills
 * the map view's fields from a map, as the web's does, for Save to send. Show Setup Checklist
 * un-hides Get Started (core's setupDismissRequest) and opens it. Aircraft Beacons is the
 * fleet's iBeacon UUID and major (passive matching's test), saved on their own (core's
 * beaconSettingsRequest), as on the web.
 */
import { useEffect, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Button, Form, Host, LabeledContent, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { autocorrectionDisabled, disabled, keyboardType, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import type { InstanceSettings } from '@wingbeat/core/api/bootstrap';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getPresenceConfig } from '@wingbeat/core/api/presence';
import { getDutyRecordCounts, patchSettings } from '@wingbeat/core/api/settings';
import {
  beaconSettingsRequest, generalSettingsProblem, generalSettingsRequest, MAP_VIEW_PICKED, mapViewFields, timezoneChangeWarning, timezoneChoices,
  type GeneralFields, type GeneralSettingsRequest,
} from '@wingbeat/core/settings/general';
import { setupDismissRequest } from '@wingbeat/core/settings/get-started';
import { useAccounts } from '@/lib/accounts-context';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { onMapViewPicked } from '@/lib/map-view-pick';
import { Placeholder } from '@/lib/placeholder';
import { NAME_FIELD } from '@/lib/text-fields';
import { TIMEZONES } from '@/lib/timezones';
import { confirmDestructive, useBusy, type RunAction } from '@/lib/use-busy';

const SAVE_FAILED = 'Couldn’t save the settings';

export default function GeneralScreen() {
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (!isAdmin(bootstrap)) return <Placeholder text="Only an admin can change these settings." />;
  return <GeneralForm client={client} instance={bootstrap.instance} />;
}

/** A coordinate or zoom field, starting with `initial` (read once, when it mounts). */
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
  const [busy, run, close] = useBusy();
  const nameField = useNativeState(instance.app_name);
  const [initial] = useState<GeneralFields>(() => ({
    name: instance.app_name,
    timezone: instance.timezone,
    lat: String(instance.map_default_lat),
    lng: String(instance.map_default_lng),
    zoom: String(instance.map_default_zoom),
  }));
  const [fields, setFields] = useState(initial);
  const set = (change: Partial<GeneralFields>) => setFields((f) => ({ ...f, ...change }));
  // How many times Set from Map has filled the map view's fields: they're remounted with its
  // values (a field reads its text once), and the section says to save.
  const [picks, setPicks] = useState(0);
  useEffect(() => onMapViewPicked((view) => {
    set(mapViewFields(view));
    setPicks((n) => n + 1);
  }), []);

  const body = generalSettingsRequest(fields);
  const saved = generalSettingsRequest(initial);
  const changed = !!body && (!saved || (Object.keys(body) as (keyof GeneralSettingsRequest)[]).some((k) => body[k] !== saved[k]));
  const problem = generalSettingsProblem(fields);
  const problemFor = (...of: (keyof GeneralFields)[]) =>
    problem && of.includes(problem.field) ? <Text>{problem.message}</Text> : undefined;

  const commit = async (b: GeneralSettingsRequest) => {
    await patchSettings(client, b);
    await reload();
    close();
  };
  // The duty log's dates and times are stored in the operator's timezone, so a new one re-reads
  // them: ask first when there are any, as the web does.
  const save = () => body && run(SAVE_FAILED, async () => {
    const ask = body.timezone !== initial.timezone &&
      timezoneChangeWarning(initial.timezone, body.timezone, await getDutyRecordCounts(client));
    if (ask) confirmDestructive(run, 'Change the Timezone?', ask, 'Change', SAVE_FAILED, () => commit(body));
    else await commit(body);
  });

  const showChecklist = () => run('Couldn’t show the checklist', async () => {
    await patchSettings(client, setupDismissRequest(false));
    router.push('/settings/get-started');
  });

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !changed} onPress={save}>Save</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Name" footer={problemFor('name')}>
            <TextField text={nameField} placeholder="Name" onTextChange={(name) => set({ name })}
              modifiers={NAME_FIELD} />
          </Section>
          <Section title="Timezone"
            footer={problemFor('timezone') ?? <Text>The operator’s timezone: every date and time is read in it, the duty log’s too.</Text>}>
            <TimezonePicker value={fields.timezone} onChange={(timezone) => set({ timezone })} />
          </Section>
          <Section title="Default Map View"
            footer={problemFor('lat', 'lng', 'zoom')
              ?? <Text>{picks ? MAP_VIEW_PICKED : 'Where the map starts for everyone, before any flights are shown.'}</Text>}>
            <NumberField key={`lat-${picks}`} label="Latitude" initial={fields.lat} onChange={(lat) => set({ lat })} />
            <NumberField key={`lng-${picks}`} label="Longitude" initial={fields.lng} onChange={(lng) => set({ lng })} />
            <NumberField key={`zoom-${picks}`} label="Zoom" initial={fields.zoom} onChange={(zoom) => set({ zoom })} />
            <Button label="Set from Map" systemImage="scope"
              onPress={() => router.push({ pathname: '/settings/map-view', params: { lat: fields.lat, lng: fields.lng, zoom: fields.zoom } })} />
          </Section>
          <BeaconSection client={client} run={run} />
          <Section footer={<Text>The first-run steps for a new instance.</Text>}>
            <Button label="Show Setup Checklist" onPress={showChecklist} />
          </Section>
        </Form>
      </Host>
    </>
  );
}

/**
 * The fleet's iBeacon UUID and major, loaded from GET /api/presence/config (they aren't in
 * bootstrap), and saved with their own button.
 */
function BeaconSection({ client, run }: { client: ApiClient; run: RunAction }) {
  const [loaded, setLoaded] = useState<{ uuid: string; major: string } | null>(null);
  // Not loaded, the fields stay hidden: saving blank ones would clear the stored values.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    getPresenceConfig(client).then((c) => {
      if (live) setLoaded({ uuid: c.uuid ?? '', major: c.major == null ? '' : String(c.major) });
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [client, attempt]);
  if (failed) {
    return (
      <Section title="Aircraft Beacons" footer={<Text>Couldn’t load the beacon settings.</Text>}>
        <Button label="Try Again" onPress={() => setAttempt((n) => n + 1)} />
      </Section>
    );
  }
  if (!loaded) return <Section title="Aircraft Beacons"><Text>Loading…</Text></Section>;
  return <BeaconFields client={client} run={run} initial={loaded} onSaved={setLoaded} />;
}

function BeaconFields({ client, run, initial, onSaved }: {
  client: ApiClient; run: RunAction; initial: { uuid: string; major: string }; onSaved: (v: { uuid: string; major: string }) => void;
}) {
  const uuidField = useNativeState(initial.uuid);
  const majorField = useNativeState(initial.major);
  const [uuid, setUuid] = useState(initial.uuid);
  const [major, setMajor] = useState(initial.major);
  const body = beaconSettingsRequest({ uuid, major });
  const saved = beaconSettingsRequest(initial);
  const changed = typeof body !== 'string' && (typeof saved === 'string' || body.beacon_uuid !== saved.beacon_uuid || body.beacon_major !== saved.beacon_major);
  const save = () => typeof body !== 'string' && run('Couldn’t save the beacon settings', async () => {
    await patchSettings(client, body);
    onSaved({ uuid: body.beacon_uuid, major: body.beacon_major });
  });
  return (
    <Section title="Aircraft Beacons"
      footer={<Text>{typeof body === 'string' ? body : 'The iBeacon identity every aircraft’s beacon shares. Each aircraft’s minor is on its page. Being tested: nothing uses it yet.'}</Text>}>
      <LabeledContent label="UUID">
        <TextField text={uuidField} placeholder="UUID" onTextChange={setUuid}
          modifiers={[textInputAutocapitalization('never'), autocorrectionDisabled()]} />
      </LabeledContent>
      <LabeledContent label="Major">
        <TextField text={majorField} placeholder="Major" onTextChange={setMajor} modifiers={[keyboardType('ascii-capable-number-pad')]} />
      </LabeledContent>
      <Button label="Save Beacon Settings" onPress={save} modifiers={[disabled(!changed)]} />
    </Section>
  );
}

/** "America/Indiana/Knox" → ["America", "Indiana/Knox"]; a zone with no region ("UTC") is its own. */
const zoneParts = (tz: string): [string, string] => {
  const i = tz.indexOf('/');
  return i < 0 ? [tz, ''] : [tz.slice(0, i), tz.slice(i + 1)];
};
const partLabel = (part: string) => part.replace(/_/g, ' ').replace(/\//g, ' / ');

/**
 * A timezone (core's timezoneChoices), picked as its region and then its city, since one menu
 * of 400-odd would be a long scroll. A new region picks its first city, which the City menu
 * then shows.
 */
function TimezonePicker({ value, onChange }: { value: string; onChange: (tz: string) => void }) {
  const zones = timezoneChoices(TIMEZONES, value);
  const [region, city] = zoneParts(value);
  const regions = [...new Set(zones.map((z) => zoneParts(z)[0]))];
  const cities = zones.filter((z) => zoneParts(z)[0] === region);
  return (
    <>
      <ChoicePicker label="Region" value={region} choices={regions.map((r) => ({ value: r, label: partLabel(r) }))}
        onChange={(r) => { if (r !== region) onChange(zones.find((z) => zoneParts(z)[0] === r)!); }} />
      {city !== '' && (
        <ChoicePicker label="City" value={value} choices={cities.map((z) => ({ value: z, label: partLabel(zoneParts(z)[1]) }))}
          onChange={onChange} />
      )}
    </>
  );
}
