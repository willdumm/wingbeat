/**
 * A Settings row that opens a page on the Settings stack: the page's symbol and name, then a
 * chevron, as iOS Settings' rows. The symbol is the native `Label`'s, so the list sizes it with
 * the row's text (an `Image` alone defaults to 24 pt), and the button's tint colors it.
 * Not a SwiftUI `NavigationLink`, which would draw the chevron itself: it needs a SwiftUI
 * navigation stack, and the app's stacks are React Navigation's (as `ChoicePicker`'s note
 * says). Android: a `ListItem` with a leading icon and a trailing chevron
 * (docs/mobile-design-principles.md, 2).
 */
import { Button, HStack, Image, Label, Spacer, Text } from '@expo/ui/swift-ui';
import { font, foregroundStyle, tint } from '@expo/ui/swift-ui/modifiers';
import type { SFSymbol } from 'sf-symbols-typescript';
import { PRIMARY } from './text-styles';
import { useTokens } from './theme';

export function SettingsLink({ title, systemImage, onPress }: { title: string; systemImage: SFSymbol; onPress: () => void }) {
  const t = useTokens();
  return (
    <Button onPress={onPress} modifiers={[tint(t['accent'])]}>
      <HStack>
        <Label systemImage={systemImage}>
          <Text modifiers={[PRIMARY]}>{title}</Text>
        </Label>
        <Spacer />
        <DisclosureChevron />
      </HStack>
    </Button>
  );
}

/**
 * A row's trailing chevron for a button that opens a page, drawn as a `NavigationLink`'s:
 * footnote-sized and semibold (so it scales with Dynamic Type), in the tertiary label color.
 */
export function DisclosureChevron() {
  return (
    <Image systemName="chevron.forward"
      modifiers={[font({ textStyle: 'footnote', weight: 'semibold' }), foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]} />
  );
}
