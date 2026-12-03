/** The toolbar's Filter button (Flights, Analytics): filled while the filter hides flights. */
import { Stack } from 'expo-router';

export function FilterToolbarButton({ filtered, onPress }: { filtered: boolean; onPress: () => void }) {
  return (
    <Stack.Toolbar.Button icon={filtered ? 'line.3.horizontal.decrease.circle.fill' : 'line.3.horizontal.decrease.circle'}
      accessibilityLabel={filtered ? 'Filter (on)' : 'Filter'} onPress={onPress} />
  );
}
