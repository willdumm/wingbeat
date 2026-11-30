/**
 * A Settings list row an admin edits and deletes: a tap opens it; touch and hold for Edit,
 * `menu` (more items) and Delete, or swipe to delete. `children` is the row's content.
 */
import type { ReactElement, ReactNode } from 'react';
import { Button, ContextMenu, SwipeActions } from '@expo/ui/swift-ui';

export function MenuRow({ onOpen, onDelete, menu, children }: {
  onOpen: () => void;
  onDelete: () => void;
  menu?: ReactNode;
  children: ReactElement;
}) {
  const deleteButton = <Button role="destructive" label="Delete" systemImage="trash" onPress={onDelete} />;
  return (
    <SwipeActions>
      <ContextMenu>
        <ContextMenu.Items>
          <Button label="Edit" systemImage="pencil" onPress={onOpen} />
          {menu}
          {deleteButton}
        </ContextMenu.Items>
        <ContextMenu.Trigger>
          <Button onPress={onOpen}>{children}</Button>
        </ContextMenu.Trigger>
      </ContextMenu>
      <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{deleteButton}</SwipeActions.Actions>
    </SwipeActions>
  );
}
