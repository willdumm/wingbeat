/**
 * Settings → Map Content's overlay form (a modal; param id, the overlay to edit, or none for a
 * new one): its label, tile URL, attribution and max native zoom, with Look up details
 * (lib/tile-layer-form.tsx), whether it starts on, and, per basemap (GET /api/basemaps, hidden
 * and vector ones too, by key, as the web's), Default, On or Off (core's overlayBasemapChoice
 * and overlayBasemapDefaults, which keep a basemap the form has no choice for). Save sends
 * core's overlayRequest, reloads the bootstrap so the maps redraw, and closes; the list
 * reloads when it's shown.
 */
import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Form, Host, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getBasemaps } from '@wingbeat/core/api/basemaps';
import { createOverlay, getOverlays, updateOverlay, type TileOverlay } from '@wingbeat/core/api/overlays';
import {
  tileUrlPlaceholder, OVERLAY_BASEMAP_CHOICES, overlayBasemapChoice, overlayBasemapDefaults, overlayRequest,
  tileLayerFields, type OverlayBasemapChoice,
} from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { LoadedRows } from '@/lib/loaded-rows';
import { Placeholder } from '@/lib/placeholder';
import { useIntParam } from '@/lib/route-params';
import { TileLayerSections } from '@/lib/tile-layer-form';
import { useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

export default function OverlayScreen() {
  const router = useRouter();
  const id = useIntParam('id');
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const admin = bootstrap?.me.role === 'admin';
  // Only an edit needs the row.
  const overlays = useLoaded(admin && id != null ? getOverlays : null);

  const cancel = (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
  const placeholder = (text?: string) => <>{cancel}<Placeholder text={text} /></>;
  if (!bootstrap?.instance || !client) return placeholder();
  if (!admin) return placeholder('Only an admin can change the overlays.');
  if (id == null) return <OverlayForm client={client} editing={null} />;
  if (overlays.failed && !overlays.data) return placeholder(`Couldn’t load the overlay: ${overlays.failed}`);
  if (!overlays.data) return placeholder();
  const editing = overlays.data.overlays.find((o) => o.id === id);
  if (!editing) return placeholder('This overlay isn’t on the server any more.');
  return <OverlayForm client={client} editing={editing} />;
}

function OverlayForm({ client, editing }: { client: ApiClient; editing: TileOverlay | null }) {
  const router = useRouter();
  const { reload: reloadBootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const basemaps = useLoaded(getBasemaps);
  const [initial] = useState(() => tileLayerFields(editing ?? undefined));
  const [fields, setFields] = useState(initial);
  const [defaultEnabled, setDefaultEnabled] = useState(!!editing?.default_enabled);
  // Only the basemaps picked here; the others keep what's saved.
  const [choices, setChoices] = useState<Record<string, OverlayBasemapChoice>>({});
  const saved = editing?.default_enabled_by_basemap ?? null;
  const body = overlayRequest(fields, defaultEnabled, overlayBasemapDefaults(saved, choices));

  const save = () => typeof body !== 'string' && run(editing ? 'Couldn’t save the overlay' : 'Couldn’t add the overlay', async () => {
    if (editing) await updateOverlay(client, editing.id, body);
    else await createOverlay(client, body);
    await reloadBootstrap();
    router.back();
  });

  return (
    <>
      <Stack.Screen options={{ title: editing ? 'Edit Overlay' : 'Add Overlay' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || typeof body === 'string'} onPress={save}>
          {editing ? 'Save' : 'Add'}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <TileLayerSections client={client} initial={initial} editing={!!editing} fields={fields} onChange={setFields}
            urlLabel="Tile URL" urlPlaceholder={tileUrlPlaceholder('raster')} lookup
            problem={typeof body === 'string' ? body : null} />
          <Section title="Default per Basemap"
            footer={<Text>Whether the overlay starts on over each basemap. Default follows On by Default.</Text>}>
            <Toggle label="On by Default" isOn={defaultEnabled} onIsOnChange={setDefaultEnabled} />
            <LoadedRows loaded={basemaps} what="the basemaps">
              {(d) => d.basemaps.map((b) => (
                <ChoicePicker key={b.key} label={b.label} choices={OVERLAY_BASEMAP_CHOICES}
                  value={choices[b.key] ?? overlayBasemapChoice(saved, b.key)}
                  onChange={(c) => setChoices((all) => ({ ...all, [b.key]: c }))} />
              ))}
            </LoadedRows>
          </Section>
        </Form>
      </Host>
    </>
  );
}
