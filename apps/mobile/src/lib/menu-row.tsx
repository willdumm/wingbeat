/**
 * A Settings list row with a touch-and-hold menu and swipe actions: `menu` is the menu's items,
 * `trailing` and `leading` the swipe actions at each edge. A tap runs `onOpen`, when there is
 * one. A full swipe runs the first trailing action only with `fullSwipe`. `children` is the
 * row's content.
 */
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { Button, ContextMenu, SwipeActions } from '@expo/ui/swift-ui';

export function MenuRow({ onOpen, menu, trailing, leading, fullSwipe = false, children }: {
  onOpen?: () => void;
  menu: ReactNode;
  trailing?: ReactNode;
  leading?: ReactNode;
  fullSwipe?: boolean;
  children: ReactElement;
}) {
  return (
    <SwipeActions>
      <ContextMenu>
        <ContextMenu.Items>{menu}</ContextMenu.Items>
        <ContextMenu.Trigger>
          {onOpen ? <Button onPress={onOpen}>{children}</Button> : children}
        </ContextMenu.Trigger>
      </ContextMenu>
      {trailing && <SwipeActions.Actions edge="trailing" allowsFullSwipe={fullSwipe}>{trailing}</SwipeActions.Actions>}
      {leading && <SwipeActions.Actions edge="leading">{leading}</SwipeActions.Actions>}
    </SwipeActions>
  );
}

/** The menu's Edit item. */
export function EditItem({ onPress }: { onPress: () => void }) {
  return <Button label="Edit" systemImage="pencil" onPress={onPress} />;
}

/** A destructive item, for the menu and the trailing swipe. */
export function DeleteItem({ label = 'Delete', systemImage = 'trash', onPress }: {
  label?: string;
  systemImage?: ComponentProps<typeof Button>['systemImage'];
  onPress: () => void;
}) {
  return <Button role="destructive" label={label} systemImage={systemImage} onPress={onPress} />;
}

/** The common row: tap or Edit opens it, `menu` adds items before Delete, and a swipe deletes. */
export function EditDeleteRow({ onOpen, onDelete, deleteLabel, menu, children }: {
  onOpen: () => void;
  onDelete: () => void;
  deleteLabel?: string;
  menu?: ReactNode;
  children: ReactElement;
}) {
  const del = <DeleteItem label={deleteLabel} onPress={onDelete} />;
  return (
    <MenuRow onOpen={onOpen} menu={<><EditItem onPress={onOpen} />{menu}{del}</>} trailing={del}>
      {children}
    </MenuRow>
  );
}
