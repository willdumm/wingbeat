/**
 * A Settings list row: its title with a detail line under it (omitted when empty), and
 * anything trailing at the right (a "This Phone" or "Hidden" tag, a symbol).
 */
import type { ReactNode } from 'react';
import { HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';

const PRIMARY = foregroundStyle({ type: 'hierarchical', style: 'primary' });
const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });
const FOOTNOTE = font({ textStyle: 'footnote' });

export function DetailRow({ title, detail, trailing }: { title: string; detail?: string; trailing?: ReactNode }) {
  return (
    <HStack>
      <VStack alignment="leading" spacing={2}>
        <Text modifiers={[PRIMARY]}>{title}</Text>
        {!!detail && <Text modifiers={[FOOTNOTE, SECONDARY]}>{detail}</Text>}
      </VStack>
      <Spacer />
      {trailing}
    </HStack>
  );
}

/** A row's trailing tag, in the detail's style. */
export function RowTag({ text }: { text: string }) {
  return <Text modifiers={[FOOTNOTE, SECONDARY]}>{text}</Text>;
}
