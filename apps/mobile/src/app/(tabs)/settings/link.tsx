/**
 * A sign-in link to hand to someone (params url, title, and footer, optional): an invite's, or
 * this account's device link for another phone ("Add Phone", from the Account page). Its QR
 * code, for another phone's camera or the app's scanner (scan.tsx), the link itself with Copy,
 * and Share, as the web's link card (settingsCreateLinkPanel) has.
 */
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Form, Host, HStack, RNHostView, Section, ShareLink, Spacer, Text } from '@expo/ui/swift-ui';
import { textSelection } from '@expo/ui/swift-ui/modifiers';
import { CopyButton } from '@/lib/copy-button';
import { copyText } from '@/lib/clipboard';
import { ModalPlaceholder } from '@/lib/placeholder';
import { QrCode } from '@/lib/qr-code';
import { stringParam } from '@/lib/route-params';
import { FOOTNOTE } from '@/lib/text-styles';

export default function LinkScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const url = stringParam(params.url), title = stringParam(params.title) ?? undefined, footer = stringParam(params.footer);
  if (!url) return <ModalPlaceholder />;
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
              <Text modifiers={[FOOTNOTE, textSelection(true)]}>{url}</Text>
              <Spacer />
              <CopyButton text={url} />
            </HStack>
            {/* Without the clipboard, CopyButton is a ShareLink already. */}
            {copyText && <ShareLink item={url} />}
          </Section>
        </Form>
      </Host>
    </>
  );
}
