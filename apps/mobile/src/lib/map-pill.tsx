/** A pill of text floating over a map (the elevation readout, a tapped region's name). */
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { px, shadow, useTokens } from './theme';

export function MapPill({ children }: { children: ReactNode }) {
  const t = useTokens();
  return (
    <View style={{
      paddingVertical: px(t['space-1']), paddingHorizontal: px(t['space-3']),
      borderRadius: px(t['radius-pill']), backgroundColor: t['surface-float'], borderWidth: 1, borderColor: t['glass-border'],
      boxShadow: shadow(t['shadow-md']),
    }}>
      <Text style={{ fontSize: 15, fontWeight: '600', color: t['text-primary'], fontVariant: ['tabular-nums'] }}>{children}</Text>
    </View>
  );
}
