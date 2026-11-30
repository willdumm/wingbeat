/**
 * A sign-in link to hand to someone (params url, title, and footer, optional): an invite's, or
 * this account's device link for another phone ("Add Phone", from the Account page). Its QR
 * code, for another phone's camera or the app's scanner (scan.tsx), the link itself with Copy,
 * and Share, as the web's link card (settingsCreateLinkPanel) has.
 */
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Form, Host, HStack, RNHostView, Section, ShareLink, Spacer, Text } from '@expo/ui/swift-ui';
import { font, textSelection } from '@expo/ui/swift-ui/modifiers';
import { CopyButton } from '@/lib/copy-button';
import { Placeholder } from '@/lib/placeholder';
import { QrCode } from '@/lib/qr-code';

export default function LinkScreen() {
  const router = useRouter();
  const { url, title, footer } = useLocalSearchParams<{ url?: string; title?: string; footer?: string }>();
  if (!url) return <Placeholder />;
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>Done</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form>
          <Section title={title} footer={footer ? <Text>{footer}</Text> : undefined}>
            <HStack>
              <Spacer />
              <RNHostView matchContents><QrCode text={url} /></RNHostView>
              <Spacer />
            </HStack>
          </Section>
          <Section title="Link">
            <HStack>
              <Text modifiers={[font({ textStyle: 'footnote' }), textSelection(true)]}>{url}</Text>
              <Spacer />
              <CopyButton text={url} />
            </HStack>
            <ShareLink item={url} />
          </Section>
        </Form>
      </Host>
    </>
  );
}
