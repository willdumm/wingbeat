/**
 * Settings → Notifications (admin only), the web's Notifications page: the signal-gap alerts'
 * times (Save sends core's gapAlertRequest, whose reason it can't is the section's footer),
 * Pushover's shared application token (pushoverTokenRequest), and the notification targets
 * (GET /api/webhooks; core's webhookTitle and webhookDetail), loaded again when the page is
 * shown after the add form (notification-target.tsx, from +). Touch and hold a target to
 * disable, enable or delete it; a swipe deletes it.
 */
import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Button, Form, Host, LabeledContent, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { disabled, keyboardType } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { getSettings, patchSettings, type SettingsResponse } from '@wingbeat/core/api/settings';
import { deleteWebhook, getWebhooks, updateWebhook, type Webhook } from '@wingbeat/core/api/webhooks';
import {
  GAP_ALERT_STOP_DEFAULT, GAP_ALERTS_ABOUT, gapAlertRequest, NOTIFICATION_TARGETS_ABOUT, PUSHOVER_ABOUT, pushoverTokenRequest,
  webhookDeleteQuestion, webhookDetail, webhookTitle, webhookToggleRequest, type GapAlertFields,
} from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { LoadedRows } from '@/lib/loaded-rows';
import { DeleteItem, MenuRow } from '@/lib/menu-row';
import { Placeholder } from '@/lib/placeholder';
import { NO_CAPS } from '@/lib/text-fields';
import { confirmDestructive, useBusy, type RunAction } from '@/lib/use-busy';
import { useLoaded, useReloadOnFocus } from '@/lib/use-loaded';

export default function NotificationsScreen() {
  const router = useRouter();
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const admin = isAdmin(bootstrap);
  const settings = useLoaded(admin ? getSettings : null);
  const webhooks = useLoaded(admin ? getWebhooks : null);

  useReloadOnFocus(webhooks);

  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can change the notifications." />;
  const tz = bootstrap.instance.timezone;

  const toggle = (hook: Webhook) => run(hook.active ? 'Couldn’t disable the target' : 'Couldn’t enable the target', async () => {
    await updateWebhook(client, hook.id, webhookToggleRequest(hook));
    await webhooks.reload();
  });
  const remove = (hook: Webhook) => confirmDestructive(run, 'Delete Target?', webhookDeleteQuestion(hook), 'Delete',
    'Couldn’t delete the target', async () => {
      await deleteWebhook(client, hook.id);
      await webhooks.reload();
    });

  const targetRow = (hook: Webhook) => {
    const deleteButton = <DeleteItem onPress={() => remove(hook)} />;
    // The web shows the last delivery's error as the detail's tooltip.
    const detail = webhookDetail(tz, hook) + (hook.last_error ? '\n' + hook.last_error : '');
    return (
      <MenuRow key={hook.id} trailing={deleteButton}
        menu={(
          <>
            <Button label={hook.active ? 'Disable' : 'Enable'} systemImage={hook.active ? 'pause.circle' : 'play.circle'}
              onPress={() => toggle(hook)} />
            {deleteButton}
          </>
        )}>
        <DetailRow title={webhookTitle(hook)} detail={detail} trailing={hook.active ? undefined : <RowTag text="Disabled" />} />
      </MenuRow>
    );
  };

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="plus" accessibilityLabel="Add Notification Target" disabled={busy}
          onPress={() => router.push('/settings/notification-target')} />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          {settings.data
            ? <SettingsSections client={client} saved={settings.data} reload={settings.reload} busy={busy} run={run} />
            : (
              <Section title="Signal-Gap Alerts">
                <LoadedRows loaded={settings} what="the settings">{() => null}</LoadedRows>
              </Section>
            )}
          <Section title="Targets"
            footer={<Text>{NOTIFICATION_TARGETS_ABOUT + ' Touch and hold one to disable or delete it, or swipe to delete it.'}</Text>}>
            <LoadedRows loaded={webhooks} what="the targets">
              {(d) => d.webhooks.length ? d.webhooks.map(targetRow) : <DetailRow title="No targets yet" detail="Tap + to add one." />}
            </LoadedRows>
          </Section>
        </Form>
      </Host>
    </>
  );
}

/** The signal-gap and Pushover sections, from the settings as loaded (read once, when they mount). */
function SettingsSections({ client, saved, reload, busy, run }: {
  client: ApiClient;
  saved: SettingsResponse;
  reload: () => Promise<void>;
  busy: boolean;
  run: RunAction;
}) {
  const [initial] = useState<GapAlertFields & { token: string }>(() => ({
    after: saved.gap_alert_minutes ?? '',
    stopAfter: saved.gap_alert_stop_minutes ?? '',
    token: saved.pushover_api_token ?? '',
  }));
  const afterField = useNativeState(initial.after);
  const stopField = useNativeState(initial.stopAfter);
  const tokenField = useNativeState(initial.token);
  const [gap, setGap] = useState<GapAlertFields>(initial);
  const [token, setToken] = useState(initial.token);
  // What's saved now, so Save is offered only for a change.
  const [savedGap, setSavedGap] = useState<GapAlertFields>(initial);
  const [savedToken, setSavedToken] = useState(initial.token);

  const gapBody = gapAlertRequest(gap);
  // A blank stop time isn't sent (gapAlertRequest), so it keeps the saved one.
  const keptStop = gap.stopAfter.trim() || savedGap.stopAfter.trim();
  const gapChanged = gap.after.trim() !== savedGap.after.trim() || keptStop !== savedGap.stopAfter.trim();
  const saveGap = () => typeof gapBody !== 'string' && run('Couldn’t save the alert times', async () => {
    await patchSettings(client, gapBody);
    const now = { after: gap.after.trim(), stopAfter: keptStop };
    setSavedGap(now);
    setGap(now);
    stopField.set(keptStop);
    await reload();
  });
  const tokenBody = pushoverTokenRequest(token);
  const saveToken = () => run('Couldn’t save the token', async () => {
    await patchSettings(client, tokenBody);
    setSavedToken(tokenBody.pushover_api_token);
    await reload();
  });

  return (
    <>
      <Section title="Signal-Gap Alerts" footer={<Text>{gapChanged && typeof gapBody === 'string' ? gapBody : GAP_ALERTS_ABOUT}</Text>}>
        <LabeledContent label="Alert After (Minutes)">
          <TextField text={afterField} placeholder="Minutes" onTextChange={(after) => setGap((g) => ({ ...g, after }))}
            modifiers={[keyboardType('ascii-capable-number-pad')]} />
        </LabeledContent>
        <LabeledContent label="Stop Alerts After (Minutes)">
          <TextField text={stopField} placeholder={String(GAP_ALERT_STOP_DEFAULT)} onTextChange={(stopAfter) => setGap((g) => ({ ...g, stopAfter }))}
            modifiers={[keyboardType('ascii-capable-number-pad')]} />
        </LabeledContent>
        <Button label="Save" modifiers={[disabled(busy || !gapChanged || typeof gapBody === 'string')]} onPress={saveGap} />
      </Section>
      <Section title="Pushover" footer={<Text>{PUSHOVER_ABOUT}</Text>}>
        <LabeledContent label="Application Token">
          <TextField text={tokenField} placeholder="From pushover.net/apps/build" onTextChange={setToken}
            modifiers={NO_CAPS} />
        </LabeledContent>
        <Button label="Save Token" modifiers={[disabled(busy || tokenBody.pushover_api_token === savedToken)]} onPress={saveToken} />
      </Section>
    </>
  );
}
