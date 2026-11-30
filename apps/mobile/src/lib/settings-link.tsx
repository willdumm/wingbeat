/**
 * A Settings row that opens a page on the Settings stack: the page's symbol and name, then a
 * chevron, as iOS Settings' rows. Android: a `ListItem` with a leading icon and a trailing
 * chevron (docs/mobile-design-principles.md, 2).
 */
import { Button, HStack, Image, Label, Spacer, Text } from '@expo/ui/swift-ui';
import { foregroundStyle } from '@expo/ui/swift-ui/modifiers';
import type { SFSymbol } from 'sf-symbols-typescript';
import { useTokens } from './theme';

const PRIMARY = foregroundStyle({ type: 'hierarchical', style: 'primary' });

export function SettingsLink({ title, systemImage, onPress }: { title: string; systemImage: SFSymbol; onPress: () => void }) {
  const t = useTokens();
  return (
    <Button onPress={onPress}>
      <HStack>
        <Label icon={<Image systemName={systemImage} color={t['accent']} />}>
          <Text modifiers={[PRIMARY]}>{title}</Text>
        </Label>
        <Spacer />
        <Image systemName="chevron.right" size={13} color={t['text-faint']} />
      </HStack>
    </Button>
  );
}
