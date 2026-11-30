/**
 * Settings → Map Content (admin only), the web's Map content page: the basemaps (GET
 * /api/basemaps, hidden ones too, in display order; core's basemapKindName) and the tile
 * overlays (GET /api/overlays; overlayDetail), each list loaded again when the page is shown
 * after its form (basemap.tsx, overlay.tsx). A tap edits a row; touch and hold a basemap to
 * move it up or down, hide or show it, or delete it, and an overlay to delete it; a swipe
 * deletes either. Every change reloads the bootstrap too, so the maps redraw at once.
 */
import { useEffect, useRef } from 'react';
import { useIsFocused, useRouter } from 'expo-router';
import { Button, ContextMenu, Form, Host, Section, SwipeActions, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import {
  deleteBasemap, getBasemaps, reorderBasemaps, updateBasemap, type BasemapOrderRequest, type BasemapRow,
} from '@wingbeat/core/api/basemaps';
import { deleteOverlay, getOverlays, type TileOverlay } from '@wingbeat/core/api/overlays';
import { basemapKindName, basemapMoveRequest, overlayDetail, tileLayerDeleteQuestion } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { LoadedRows } from '@/lib/loaded-rows';
import { Placeholder } from '@/lib/placeholder';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded, type Loaded } from '@/lib/use-loaded';

export default function MapContentScreen() {
  const router = useRouter();
  const { client } = useAccounts();
  const { bootstrap, reload: reloadBootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const admin = bootstrap?.me.role === 'admin';
  const basemaps = useLoaded(admin ? getBasemaps : null);
  const overlays = useLoaded(admin ? getOverlays : null);

  // useLoaded loads the lists when the page opens (and for another account); this is for
  // coming back to it from a form.
  const focused = useIsFocused();
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && !wasFocused.current) { basemaps.reload(); overlays.reload(); }
    wasFocused.current = focused;
  }, [focused]);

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
    const remove = () => confirmDestructive(run, 'Delete Basemap?', tileLayerDeleteQuestion(b), 'Delete', 'Couldn’t delete the basemap',
      change(basemaps, () => deleteBasemap(client, b.id)));
    const deleteButton = <Button role="destructive" label="Delete" systemImage="trash" onPress={remove} />;
    const open = () => router.push({ pathname: '/settings/basemap', params: { id: String(b.id) } });
    return (
      <SwipeActions key={b.id}>
        <ContextMenu>
          <ContextMenu.Items>
            <Button label="Edit" systemImage="pencil" onPress={open} />
            <Button label="Move Up" systemImage="arrow.up" modifiers={[disabled(!up)]} onPress={() => reorder(up)} />
            <Button label="Move Down" systemImage="arrow.down" modifiers={[disabled(!down)]} onPress={() => reorder(down)} />
            <Button label={b.shown ? 'Hide' : 'Show'} systemImage={b.shown ? 'eye.slash' : 'eye'}
              onPress={() => run('Couldn’t save the basemap', change(basemaps, () => updateBasemap(client, b.id, { shown: !b.shown })))} />
            {deleteButton}
          </ContextMenu.Items>
          <ContextMenu.Trigger>
            <Button onPress={open}>
              <DetailRow title={b.label} detail={basemapKindName(b)} trailing={b.shown ? undefined : <RowTag text="Hidden" />} />
            </Button>
          </ContextMenu.Trigger>
        </ContextMenu>
        <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{deleteButton}</SwipeActions.Actions>
      </SwipeActions>
    );
  };

  const overlayRow = (ov: TileOverlay) => {
    const remove = () => confirmDestructive(run, 'Delete Overlay?', tileLayerDeleteQuestion(ov), 'Delete', 'Couldn’t delete the overlay',
      change(overlays, () => deleteOverlay(client, ov.id)));
    const deleteButton = <Button role="destructive" label="Delete" systemImage="trash" onPress={remove} />;
    const open = () => router.push({ pathname: '/settings/overlay', params: { id: String(ov.id) } });
    return (
      <SwipeActions key={ov.id}>
        <ContextMenu>
          <ContextMenu.Items>
            <Button label="Edit" systemImage="pencil" onPress={open} />
            {deleteButton}
          </ContextMenu.Items>
          <ContextMenu.Trigger>
            <Button onPress={open}><DetailRow title={ov.label} detail={overlayDetail(ov)} /></Button>
          </ContextMenu.Trigger>
        </ContextMenu>
        <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{deleteButton}</SwipeActions.Actions>
      </SwipeActions>
    );
  };

  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[disabled(busy)]}>
        <Section title="Basemaps"
          footer={<Text>The map’s base layers, in the map picker’s order. Touch and hold one to move, hide or delete it.</Text>}>
          <LoadedRows loaded={basemaps} what="the basemaps">
            {(d) => d.basemaps.length ? d.basemaps.map(basemapRow) : <DetailRow title="No basemaps configured" />}
          </LoadedRows>
          <Button label="Add Basemap" systemImage="plus" onPress={() => router.push('/settings/basemap')} />
        </Section>
        <Section title="Overlays"
          footer={<Text>Tile layers drawn over the basemap, which viewers turn on and off in the map’s layers.</Text>}>
          <LoadedRows loaded={overlays} what="the overlays">
            {(d) => d.overlays.length ? d.overlays.map(overlayRow) : <DetailRow title="No overlays configured" />}
          </LoadedRows>
          <Button label="Add Overlay" systemImage="plus" onPress={() => router.push('/settings/overlay')} />
        </Section>
        <Section title="Regions and Named Points">
          <DetailRow title="On the web for now" />
        </Section>
      </Form>
    </Host>
  );
}
