/**
 * Settings → Map Content (admin only), the web's Map content page: the basemaps (GET
 * /api/basemaps, hidden ones too, in display order; core's basemapKindName) and the tile
 * overlays (GET /api/overlays; overlayDetail), each list loaded again when the page is shown
 * after its form (basemap.tsx, overlay.tsx). A tap edits a row; touch and hold a basemap to
 * move it up or down, hide or show it, or delete it, and an overlay to delete it; a swipe
 * deletes either. Every change reloads the bootstrap too, so the maps redraw at once. Places
 * opens the named-points and regions map editors (named-points.tsx, regions.tsx).
 */
import type { ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { Button, ContextMenu, Form, Host, Section, SwipeActions, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import {
  deleteBasemap, getBasemaps, reorderBasemaps, updateBasemap, type BasemapOrderRequest, type BasemapRow,
} from '@wingbeat/core/api/basemaps';
import { deleteOverlay, getOverlays, type TileOverlay } from '@wingbeat/core/api/overlays';
import {
  BASEMAPS_ABOUT, basemapKindName, basemapMoveRequest, OVERLAYS_ABOUT, overlayDetail, tileLayerDeleteQuestion,
} from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { LoadedRows } from '@/lib/loaded-rows';
import { Placeholder } from '@/lib/placeholder';
import { SettingsLink } from '@/lib/settings-link';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded, useReloadOnFocus, type Loaded } from '@/lib/use-loaded';

export default function MapContentScreen() {
  const router = useRouter();
  const { client } = useAccounts();
  const { bootstrap, reload: reloadBootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const admin = bootstrap?.me.role === 'admin';
  const basemaps = useLoaded(admin ? getBasemaps : null);
  const overlays = useLoaded(admin ? getOverlays : null);

  useReloadOnFocus(basemaps, overlays);

  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can change the map content." />;

  // A write, then the list it changed and the maps. A failed one (a 409 included: another
  // admin changed the list) reloads the list too, to show theirs.
  const change = (list: Loaded<unknown>, fn: () => Promise<unknown>) => async () => {
    try {
      await fn();
    } finally {
      await list.reload();
    }
    await reloadBootstrap();
  };
  const reorder = (body: BasemapOrderRequest | null) =>
    body && run('Couldn’t reorder the basemaps', change(basemaps, () => reorderBasemaps(client, body)));

  const basemapRow = (b: BasemapRow, i: number, all: BasemapRow[]) => {
    const up = basemapMoveRequest(all, i, -1);
    const down = basemapMoveRequest(all, i, 1);
    return (
      <TileLayerRow key={b.id} title={b.label} detail={basemapKindName(b)} trailing={b.shown ? undefined : <RowTag text="Hidden" />}
        onOpen={() => router.push({ pathname: '/settings/basemap', params: { id: String(b.id) } })}
        onDelete={() => confirmDestructive(run, 'Delete Basemap?', tileLayerDeleteQuestion(b), 'Delete', 'Couldn’t delete the basemap',
          change(basemaps, () => deleteBasemap(client, b.id)))}>
        <Button label="Move Up" systemImage="arrow.up" modifiers={[disabled(!up)]} onPress={() => reorder(up)} />
        <Button label="Move Down" systemImage="arrow.down" modifiers={[disabled(!down)]} onPress={() => reorder(down)} />
        <Button label={b.shown ? 'Hide' : 'Show'} systemImage={b.shown ? 'eye.slash' : 'eye'}
          onPress={() => run('Couldn’t save the basemap', change(basemaps, () => updateBasemap(client, b.id, { shown: !b.shown })))} />
      </TileLayerRow>
    );
  };

  const overlayRow = (ov: TileOverlay) => (
    <TileLayerRow key={ov.id} title={ov.label} detail={overlayDetail(ov)}
      onOpen={() => router.push({ pathname: '/settings/overlay', params: { id: String(ov.id) } })}
      onDelete={() => confirmDestructive(run, 'Delete Overlay?', tileLayerDeleteQuestion(ov), 'Delete', 'Couldn’t delete the overlay',
        change(overlays, () => deleteOverlay(client, ov.id)))} />
  );

  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[disabled(busy)]}>
        <Section title="Basemaps"
          footer={<Text>{BASEMAPS_ABOUT + ' Touch and hold one to move, hide or delete it.'}</Text>}>
          <LoadedRows loaded={basemaps} what="the basemaps">
            {(d) => d.basemaps.length ? d.basemaps.map(basemapRow) : <DetailRow title="No basemaps configured" />}
          </LoadedRows>
          <Button label="Add Basemap" systemImage="plus" onPress={() => router.push('/settings/basemap')} />
        </Section>
        <Section title="Overlays"
          footer={<Text>{OVERLAYS_ABOUT}</Text>}>
          <LoadedRows loaded={overlays} what="the overlays">
            {(d) => d.overlays.length ? d.overlays.map(overlayRow) : <DetailRow title="No overlays configured" />}
          </LoadedRows>
          <Button label="Add Overlay" systemImage="plus" onPress={() => router.push('/settings/overlay')} />
        </Section>
        <Section title="Places">
          <SettingsLink title="Named Points" systemImage="mappin.and.ellipse" onPress={() => router.push('/settings/named-points')} />
          <SettingsLink title="Regions" systemImage="square.dashed" onPress={() => router.push('/settings/regions')} />
        </Section>
      </Form>
    </Host>
  );
}

/** A basemap's or overlay's row: a tap opens it; touch and hold for Edit, `children` and Delete, or swipe to delete. */
function TileLayerRow({ title, detail, trailing, onOpen, onDelete, children }: {
  title: string;
  detail: string;
  trailing?: ReactNode;
  onOpen: () => void;
  onDelete: () => void;
  children?: ReactNode;
}) {
  const deleteButton = <Button role="destructive" label="Delete" systemImage="trash" onPress={onDelete} />;
  return (
    <SwipeActions>
      <ContextMenu>
        <ContextMenu.Items>
          <Button label="Edit" systemImage="pencil" onPress={onOpen} />
          {children}
          {deleteButton}
        </ContextMenu.Items>
        <ContextMenu.Trigger>
          <Button onPress={onOpen}><DetailRow title={title} detail={detail} trailing={trailing} /></Button>
        </ContextMenu.Trigger>
      </ContextMenu>
      <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{deleteButton}</SwipeActions.Actions>
    </SwipeActions>
  );
}
