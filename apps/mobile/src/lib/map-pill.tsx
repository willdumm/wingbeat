/**
 * A pill of text floating over a map (the elevation readout, a tapped region's name), or, as
 * a 'note', a card of secondary text across the map's width (the map view picker's help).
 */
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { px, shadow, useTokens } from './theme';

export function MapPill({ variant = 'pill', children }: { variant?: 'pill' | 'note'; children: ReactNode }) {
  const t = useTokens();
  const note = variant === 'note';
  return (
    <View style={{
      ...(note ? { alignSelf: 'stretch' } : null),
      paddingVertical: px(t[note ? 'space-2' : 'space-1']), paddingHorizontal: px(t['space-3']),
      borderRadius: px(t[note ? 'radius-md' : 'radius-pill']), backgroundColor: t['surface-float'], borderWidth: 1,
      borderColor: t['glass-border'], boxShadow: shadow(t['shadow-md']),
    }}>
      <Text style={note
        ? { fontSize: 13, color: t['text-secondary'] }
        : { fontSize: 15, fontWeight: '600', color: t['text-primary'], fontVariant: ['tabular-nums'] }}>
        {children}
      </Text>
    </View>
  );
}
