/**
 * Settings → Map Content's basemap form (a modal; param id, the basemap to edit, or none for a
 * new one): its kind (picked only when adding), label, URL, attribution and max native zoom,
 * with Look up details for a raster one (lib/tile-layer-form.tsx). Save sends core's
 * basemapRequest, as the web's, reloads the bootstrap so the maps redraw, and closes; the list
 * reloads when it's shown.
 */
import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Form, Host, Section } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { createBasemap, getBasemaps, updateBasemap, type BasemapRow } from '@wingbeat/core/api/basemaps';
import {
  BASEMAP_KIND_CHOICES, basemapRequest, basemapUrlLabel, tileUrlPlaceholder, tileLayerFields, type BasemapKind,
} from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { Placeholder } from '@/lib/placeholder';
import { useIntParam } from '@/lib/route-params';
import { TileLayerSections } from '@/lib/tile-layer-form';
import { useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

export default function BasemapScreen() {
  const router = useRouter();
  const id = useIntParam('id');
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const admin = bootstrap?.me.role === 'admin';
  // Only an edit needs the row.
  const basemaps = useLoaded(admin && id != null ? getBasemaps : null);

  const cancel = (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
  const placeholder = (text?: string) => <>{cancel}<Placeholder text={text} /></>;
  if (!bootstrap?.instance || !client) return placeholder();
  if (!admin) return placeholder('Only an admin can change the basemaps.');
  if (id == null) return <BasemapForm client={client} editing={null} />;
  if (basemaps.failed && !basemaps.data) return placeholder(`Couldn’t load the basemap: ${basemaps.failed}`);
  if (!basemaps.data) return placeholder();
  const editing = basemaps.data.basemaps.find((b) => b.id === id);
  if (!editing) return placeholder('This basemap isn’t on the server any more.');
  return <BasemapForm client={client} editing={editing} />;
}

function BasemapForm({ client, editing }: { client: ApiClient; editing: BasemapRow | null }) {
  const router = useRouter();
  const { reload: reloadBootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const [initial] = useState(() => tileLayerFields(editing ?? undefined));
  const [fields, setFields] = useState(initial);
  const [kind, setKind] = useState<BasemapKind>(editing?.kind ?? 'raster');
  const body = basemapRequest(kind, fields, !editing);

  const save = () => typeof body !== 'string' && run(editing ? 'Couldn’t save the basemap' : 'Couldn’t add the basemap', async () => {
    if (editing) await updateBasemap(client, editing.id, body);
    else await createBasemap(client, body);
    await reloadBootstrap();
    router.back();
  });

  return (
    <>
      <Stack.Screen options={{ title: editing ? 'Edit Basemap' : 'Add Basemap' }} />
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
          {!editing && (
            <Section>
              <ChoicePicker label="Type" value={kind} onChange={setKind} choices={BASEMAP_KIND_CHOICES} style="segmented" />
            </Section>
          )}
          <TileLayerSections client={client} initial={initial} editing={!!editing} fields={fields} onChange={setFields}
            urlLabel={basemapUrlLabel(kind)} urlPlaceholder={tileUrlPlaceholder(kind)} lookup={kind === 'raster'}
            problem={typeof body === 'string' ? body : null} />
        </Form>
      </Host>
    </>
  );
}
