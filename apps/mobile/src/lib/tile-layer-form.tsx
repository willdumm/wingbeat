/**
 * The basemap and overlay modals' shared guard (TileLayerModal) and fields (settings/basemap.tsx,
 * settings/overlay.tsx):
 * the label, the URL, the attribution and the max native zoom, as core's TileLayerFields, and,
 * for a raster layer, the web's Look up details (GET /api/tile-metadata; core's
 * tileLookupResult fills only the empty fields), whose status line is the last section's footer.
 * `problem` (why the form can't be saved, from core's basemapRequest or overlayRequest) is shown
 * there too, for a layer being edited or once the fields have changed. The text fields wait
 * while a lookup runs, so nothing typed meanwhile is overwritten.
 */
import { useEffect, useState, type ComponentType } from 'react';
import { Button, LabeledContent, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { disabled, keyboardType, textContentType } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getTileMetadata } from '@wingbeat/core/api/overlays';
import { TILE_LOOKUP_BUSY, TILE_LOOKUP_NO_URL, tileLookupError, tileLookupResult, type TileLayerFields } from '@wingbeat/core/settings/map-content';
import { useAccounts } from './accounts-context';
import { isAdmin, useBootstrap } from './bootstrap-context';
import { ModalPlaceholder } from './placeholder';
import { useIntParam } from './route-params';
import { NO_CAPS } from './text-fields';
import { useLoaded } from './use-loaded';

/**
 * A basemap's or overlay's modal: an admin's form for a new one or, with route param id, for
 * that one once `load` (module level, as useLoaded needs) has listed it.
 */
export function TileLayerModal<D, R extends { id: number }>({ noun, load, rows, Form }: {
  noun: 'basemap' | 'overlay';
  load: (client: ApiClient) => Promise<D>;
  rows: (data: D) => R[];
  Form: ComponentType<{ client: ApiClient; editing: R | null }>;
}) {
  const id = useIntParam('id');
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const admin = isAdmin(bootstrap);
  // Only an edit needs the row.
  const loaded = useLoaded(admin && id != null ? load : null);
  if (!bootstrap?.instance || !client) return <ModalPlaceholder />;
  if (!admin) return <ModalPlaceholder text={`Only an admin can change the ${noun}s.`} />;
  if (id == null) return <Form client={client} editing={null} />;
  if (loaded.failed && !loaded.data) return <ModalPlaceholder text={`Couldn’t load the ${noun}: ${loaded.failed}`} />;
  if (!loaded.data) return <ModalPlaceholder />;
  const editing = rows(loaded.data).find((r) => r.id === id);
  if (!editing) return <ModalPlaceholder text={`This ${noun} isn’t on the server any more.`} />;
  return <Form client={client} editing={editing} />;
}

export function TileLayerSections({ client, initial, editing, fields, onChange, urlLabel, urlPlaceholder, lookup, problem }: {
  client: ApiClient;
  /** The fields as the form opened (the text fields start from them). */
  initial: TileLayerFields;
  /** Whether it's a saved layer (whose problem is shown before anything changes). */
  editing: boolean;
  fields: TileLayerFields;
  onChange: (f: TileLayerFields) => void;
  urlLabel: string;
  urlPlaceholder: string;
  /** Whether to offer Look up details (a raster layer: vector archives publish nothing to look up). */
  lookup: boolean;
  problem: string | null;
}) {
  const labelField = useNativeState(initial.label);
  const urlField = useNativeState(initial.url);
  const attributionField = useNativeState(initial.attribution);
  const zoomField = useNativeState(initial.maxZoom);
  const [status, setStatus] = useState('');
  const [looking, setLooking] = useState(false);
  const changed = (Object.keys(initial) as (keyof TileLayerFields)[]).some((k) => fields[k].trim() !== initial[k].trim());
  // A vector basemap has no lookup, so no status from one.
  useEffect(() => { if (!lookup) setStatus(''); }, [lookup]);
  const set = (key: keyof TileLayerFields) => (value: string) => onChange({ ...fields, [key]: value });

  const lookUp = async () => {
    if (!fields.url.trim()) { setStatus(TILE_LOOKUP_NO_URL); return; }
    setLooking(true);
    setStatus(TILE_LOOKUP_BUSY);
    try {
      const r = tileLookupResult(fields, (await getTileMetadata(client, fields.url.trim())).metadata);
      labelField.set(r.fields.label);
      urlField.set(r.fields.url);
      attributionField.set(r.fields.attribution);
      zoomField.set(r.fields.maxZoom);
      onChange(r.fields);
      setStatus(r.status);
    } catch (err) {
      setStatus(tileLookupError(err));
    } finally {
      setLooking(false);
    }
  };

  const footer = [(editing || changed) && problem, status].filter(Boolean).join('\n');
  const field = [disabled(looking)];
  return (
    <>
      <Section title="Label">
        <TextField text={labelField} placeholder="Label" onTextChange={set('label')} modifiers={field} />
      </Section>
      <Section title={urlLabel}>
        <TextField text={urlField} placeholder={urlPlaceholder} onTextChange={set('url')}
          modifiers={[keyboardType('url'), textContentType('URL'), ...NO_CAPS, ...field]} />
      </Section>
      <Section footer={footer ? <Text>{footer}</Text> : undefined}>
        <LabeledContent label="Attribution">
          <TextField text={attributionField} placeholder="Optional" onTextChange={set('attribution')} modifiers={[...NO_CAPS, ...field]} />
        </LabeledContent>
        <LabeledContent label="Max Native Zoom">
          <TextField text={zoomField} placeholder="Optional" onTextChange={set('maxZoom')}
            modifiers={[keyboardType('ascii-capable-number-pad'), ...field]} />
        </LabeledContent>
        {lookup && <Button label="Look Up Details" systemImage="magnifyingglass" modifiers={[disabled(looking)]} onPress={lookUp} />}
      </Section>
    </>
  );
}
