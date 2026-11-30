/**
 * Settings → Notifications → + (a modal), the web's Add notification target: a webhook's URL
 * or a Pushover recipient's user key, an optional label, and the events it gets. Add sends
 * core's webhookCreateRequest, as the web's, and closes; the list reloads when it's shown.
 */
import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Form, Host, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import {
  autocorrectionDisabled, disabled, keyboardType, textContentType, textInputAutocapitalization,
} from '@expo/ui/swift-ui/modifiers';
import { createWebhook } from '@wingbeat/core/api/webhooks';
import {
  WEBHOOK_EVENT_CHOICES, WEBHOOK_TYPE_CHOICES, webhookCreateRequest, type WebhookEvent, type WebhookType,
} from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker, ToggleSection } from '@/lib/choice-list';
import { Placeholder } from '@/lib/placeholder';
import { useBusy } from '@/lib/use-busy';

const NO_CAPS = [textInputAutocapitalization('never'), autocorrectionDisabled()];

export default function NotificationTargetScreen() {
  const router = useRouter();
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const [type, setType] = useState<WebhookType>('webhook');
  const [url, setUrl] = useState('');
  const [pushoverUserKey, setPushoverUserKey] = useState('');
  const [label, setLabel] = useState('');
  // Kept when the other type is picked and this one again, as its value is.
  const urlField = useNativeState('');
  const keyField = useNativeState('');
  // Every event, as the web's form starts.
  const [events, setEvents] = useState<WebhookEvent[]>(() => WEBHOOK_EVENT_CHOICES.map((c) => c.value));
  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can add a notification target." />;

  const body = webhookCreateRequest({ type, url, pushoverUserKey, label, events });
  const add = () => body && run('Couldn’t add the target', async () => {
    await createWebhook(client, body);
    router.back();
  });
  const toggleEvent = (e: WebhookEvent) => setEvents((on) => (on.includes(e) ? on.filter((x) => x !== e) : [...on, e]));

  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !body} onPress={add}>Add</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section>
            <ChoicePicker label="Type" value={type} onChange={setType} choices={WEBHOOK_TYPE_CHOICES} style="segmented" />
          </Section>
          {type === 'webhook'
            ? (
              <Section title="URL" footer={<Text>Each event is POSTed to it as JSON. It must be a public https address.</Text>}>
                <TextField key="url" text={urlField} placeholder="https://example.com/hook" onTextChange={setUrl}
                  modifiers={[keyboardType('url'), textContentType('URL'), ...NO_CAPS]} />
              </Section>
            )
            : (
              <Section title="User Key" footer={<Text>The recipient’s own Pushover user key, from their pushover.net dashboard: not the application token.</Text>}>
                <TextField key="pushover" text={keyField} placeholder="Their user key" onTextChange={setPushoverUserKey} modifiers={NO_CAPS} />
              </Section>
            )}
          <Section title="Label">
            <TextField placeholder="Optional" onTextChange={setLabel} />
          </Section>
          <ToggleSection title="Events" choices={WEBHOOK_EVENT_CHOICES} isOn={(e) => events.includes(e)} onToggle={toggleEvent} />
        </Form>
      </Host>
    </>
  );
}
