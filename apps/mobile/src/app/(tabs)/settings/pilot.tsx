/**
 * Settings → Pilots → a pilot (params id), or a new one (no id): an admin's page for the web's
 * pilot edit form and Add pilot. The name saves with Save (core's pilotNameRequest, as the
 * web's); Shown saves as it's switched, as the web's Hide/Show. Their default duty is dated,
 * so it's set in their duty log, which the page links to. Each change reloads bootstrap,
 * where the app's pilots come from.
 */
import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Form, Host, Section, Text, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { autocorrectionDisabled, disabled, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { createPilot, updatePilot, type Pilot } from '@wingbeat/core/api/pilots';
import { pilotNameRequest } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { useDutyTab } from '@/lib/duty-tab';
import { usePilotActions } from '@/lib/pilot-actions';
import { Placeholder } from '@/lib/placeholder';
import { useIntParam } from '@/lib/route-params';
import { SettingsLink } from '@/lib/settings-link';
import { useBusy } from '@/lib/use-busy';

export default function PilotScreen() {
  const id = useIntParam('id');
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  if (!bootstrap || !client) return <Placeholder />;
  if (bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can edit pilots." />;
  const pilot = id == null ? null : bootstrap.pilots.find((p) => p.id === id);
  if (pilot === undefined) return <Placeholder text="This pilot isn’t on the server any more." />;
  // Mounted once the pilot is known, so the name field starts with their name.
  return <PilotForm key={pilot?.id ?? 'new'} client={client} pilot={pilot} />;
}

function PilotForm({ client, pilot }: { client: ApiClient; pilot: Pilot | null }) {
  const router = useRouter();
  const { reload } = useBootstrap();
  const { base } = useDutyTab();
  const [busy, run] = useBusy();
  const { setShown } = usePilotActions(run);
  const field = useNativeState(pilot?.name ?? '');
  const [name, setName] = useState(pilot?.name ?? '');

  const body = pilotNameRequest(name);
  const save = () => body && run(pilot ? 'Couldn’t rename the pilot' : 'Couldn’t add the pilot', async () => {
    if (pilot) await updatePilot(client, pilot.id, body);
    else await createPilot(client, body);
    await reload();
    router.back();
  });

  return (
    <>
      <Stack.Screen options={{ title: pilot ? pilot.name : 'New Pilot' }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !body || body.name === pilot?.name} onPress={save}>
          {pilot ? 'Save' : 'Add'}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Name">
            <TextField text={field} placeholder="Pilot name" onTextChange={setName}
              modifiers={[textInputAutocapitalization('words'), autocorrectionDisabled()]} />
          </Section>
          {pilot && (
            <Section footer={<Text>Hidden pilots aren’t offered in the filters and lists. Their flights and duty log stay.</Text>}>
              <Toggle label="Shown" isOn={!!pilot.active} onIsOnChange={(on) => setShown(pilot, on)} />
            </Section>
          )}
          {pilot && (
            <Section footer={<Text>Their default duty is dated, so it’s set in their duty log.</Text>}>
              <SettingsLink title="Duty Log" systemImage="calendar.badge.clock"
                onPress={() => router.navigate({ pathname: base, params: { pilot: String(pilot.id) } })} />
            </Section>
          )}
        </Form>
      </Host>
    </>
  );
}
