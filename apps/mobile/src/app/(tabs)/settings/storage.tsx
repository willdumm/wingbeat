/**
 * Settings → Storage (under This Device): clearing the active account's flight cache, which
 * downloads it all again (flights-context.tsx's clearCache, as the web's "Clear local cache").
 */
import { Alert } from 'react-native';
import { Button, Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { useFlights } from '@/lib/flights-context';
import { useBusy } from '@/lib/use-busy';

export default function StorageScreen() {
  const { store, clearCache } = useFlights();
  const [busy, run] = useBusy();

  const confirmClearCache = () => Alert.alert(
    'Clear the flight cache?',
    'The flights saved on this phone are downloaded again from the server.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => run('Couldn’t clear the cache', clearCache) },
    ],
  );

  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[disabled(busy)]}>
        <Section footer={<Text>This phone keeps a copy of the flight data. Clearing it downloads everything again from the server.</Text>}>
          <Button role="destructive" label="Clear Flight Cache" modifiers={[disabled(!store)]} onPress={confirmClearCache} />
        </Section>
      </Form>
    </Host>
  );
}
