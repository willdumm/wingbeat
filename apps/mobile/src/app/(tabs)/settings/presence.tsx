/**
 * Settings → This Device → Auto-Log Test: passive matching's data-collection test
 * (docs/mobile-app-plan.md, Decision 5, "Iteration 1"). The switch asks for Always location and
 * starts monitoring the active account's aircraft beacons (the UUID and major from General, the
 * minors from each aircraft's page); the events upload to that account (lib/presence.ts). The
 * status shows what the test depends on, and the log the newest events, uploaded or not. Only
 * on iOS 17 and later in a build with the presence module (Settings hides the link otherwise).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Stack } from 'expo-router';
import { Button, Form, Host, LabeledContent, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { getPresenceConfig } from '@wingbeat/core/api/presence';
import { useAccounts } from '@/lib/accounts-context';
import { openAppSettings } from '@/lib/app-settings';
import { DetailRow } from '@/lib/detail-row';
import { Placeholder } from '@/lib/placeholder';
import {
  beaconStateLabel, describePresenceEvent, onPresenceUpload, presence, presenceConfig, presenceEventTime, uploadPresence,
} from '@/lib/presence';
import { FOOTNOTE, SECONDARY } from '@/lib/text-styles';
import { useBusy } from '@/lib/use-busy';
import type { PresenceAuthorization, PresenceBluetooth, PresenceStatus, RecordedPresenceEvent } from '../../../../modules/wingbeat-presence';

const LOG_LENGTH = 150;

const AUTHORIZATION: Record<PresenceAuthorization, string> = {
  always: 'Always', when_in_use: 'While Using', denied: 'Denied', restricted: 'Restricted', not_determined: 'Not asked', unknown: 'Unknown',
};
const BLUETOOTH: Record<PresenceBluetooth, string> = {
  on: 'On', off: 'Off', unauthorized: 'Not allowed', unsupported: 'Unsupported', resetting: 'Resetting', unknown: 'Unknown',
  not_checked: 'Not checked yet',
};

export default function PresenceScreen() {
  const p = presence;
  const { active, client, clientFor } = useAccounts();
  const [busy, run] = useBusy();
  const [status, setStatus] = useState<PresenceStatus | null>(null);
  const [events, setEvents] = useState<RecordedPresenceEvent[]>([]);

  const refresh = useCallback(async () => {
    if (!p) return;
    const [s, e] = await Promise.all([p.getStatus(), p.recentEvents(LOG_LENGTH)]);
    setStatus(s);
    setEvents(e);
  }, [p]);

  useEffect(() => {
    if (!p) return;
    refresh().catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { refresh().catch(() => {}); }, 300);
    };
    const sub = p.addListener('onChange', later);
    const offUpload = onPresenceUpload(later);
    return () => { clearTimeout(timer); sub.remove(); offUpload(); };
  }, [p, refresh]);

  const tails = useMemo(() => new Map((status?.beacons ?? []).map((b) => [b.minor, b.tail])), [status?.beacons]);

  if (!p) return <Placeholder text="Auto-log needs iOS 17 or later." />;
  if (!status) return <Placeholder />;

  // Each ends with the status read again, so the switch shows the module's state even after a failure.
  const switchOn = () => run('Couldn’t switch auto-log on', async () => {
    try {
      if (!active || !client) throw new Error('Sign in to an account first.');
      const server = await getPresenceConfig(client);
      if (!server.uuid || server.major == null) {
        throw new Error('Set the beacon UUID and major in Settings → General first.');
      }
      // The queue's events go to the account they were recorded for: send them before switching.
      if (status.queueSize && status.accountId && status.accountId !== active.id) {
        await uploadPresence(clientFor, true);
        if ((await p.getStatus()).queueSize) {
          throw new Error(`Events recorded for ${status.host} haven’t uploaded yet. Upload them first.`);
        }
      }
      const auth = await p.requestAlwaysAuthorization();
      if (auth === 'denied' || auth === 'restricted') {
        throw new Error('Location is off for Wingbeat. Allow it (Always) in Settings.');
      }
      await p.configure(presenceConfig(active.id, active.host, server));
      await p.setEnabled(true);
    } finally {
      await refresh();
    }
  });
  const switchOff = () => run('Couldn’t switch auto-log off', async () => {
    try {
      await p.setEnabled(false);
    } finally {
      await refresh();
    }
  });
  const uploadNow = () => run('Couldn’t upload', async () => {
    await uploadPresence(clientFor, true);
    await refresh();
  });

  const auth = status.authorization ?? 'not_determined';
  const otherAccount = status.enabled && status.accountId && active && status.accountId !== active.id;
  const last = status.lastUpload;

  return (
    <>
      <Stack.Screen options={{ title: 'Auto-Log Test' }} />
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section
            footer={<Text>{status.enabled
              ? `Monitoring this phone for the aircraft beacons and uploading to ${status.host}.${otherAccount ? ' That isn’t the account open now.' : ''}`
              : 'A test: records when this phone is near each aircraft’s beacon, and its location around them, and uploads it. Nothing uses it yet.'}</Text>}>
            <Toggle label="Auto-Log My Flights" isOn={!!status.enabled} onIsOnChange={(on) => (on ? switchOn() : switchOff())} />
          </Section>

          <Section title="Status">
            <LabeledContent label="Location"><Text>{AUTHORIZATION[auth] + (status.precise === false ? ', approximate' : '')}</Text></LabeledContent>
            <LabeledContent label="Bluetooth"><Text>{BLUETOOTH[status.bluetooth ?? 'not_checked']}</Text></LabeledContent>
            <LabeledContent label="Background App Refresh"><Text>{status.backgroundRefresh ? 'On' : 'Off'}</Text></LabeledContent>
            <LabeledContent label="Location Updates"><Text>{status.locationActive ? 'Running' : 'Stopped'}</Text></LabeledContent>
            <LabeledContent label="Waiting to Upload"><Text>{String(status.queueSize ?? 0)}</Text></LabeledContent>
            <LabeledContent label="Last Upload">
              <Text>{last ? `${presenceEventTime(last.t)}${last.error ? ` · ${last.error}` : ` · ${last.stored ?? 0} new`}${last.rejected ? ` · ${last.rejected} refused${last.rejectedError ? ` (${last.rejectedError})` : ''}` : ''}` : 'Never'}</Text>
            </LabeledContent>
            {!!status.dropped && <LabeledContent label="Events Lost"><Text>{String(status.dropped)}</Text></LabeledContent>}
            {!!status.writeFailures && <LabeledContent label="Failed Saves"><Text>{String(status.writeFailures)}</Text></LabeledContent>}
            <Button label="Upload Now" onPress={uploadNow} modifiers={[disabled(!status.enabled)]} />
            {status.enabled && auth !== 'always' && <Button label="Open Settings for Always" onPress={openAppSettings} />}
          </Section>

          {status.enabled && (
            <Section title="Beacons" footer={(status.beacons?.length ?? 0) === 0
              ? <Text>No aircraft has a beacon minor. Set one on the aircraft’s page.</Text> : undefined}>
              {(status.conditions ?? []).map((c) => (
                <LabeledContent key={c.identifier} label={c.minor != null ? (tails.get(c.minor) ?? `Minor ${c.minor}`) : c.identifier}>
                  <Text>{beaconStateLabel(c.state)}</Text>
                </LabeledContent>
              ))}
            </Section>
          )}

          <Section title={`Log (newest ${LOG_LENGTH})`}>
            {events.length === 0 && <Text modifiers={[FOOTNOTE, SECONDARY]}>Nothing recorded yet.</Text>}
            {events.map((e) => {
              const { title, detail } = describePresenceEvent(e, tails);
              return <DetailRow key={e.id} title={`${presenceEventTime(e.t)}  ${title}`} detail={detail} />;
            })}
          </Section>
        </Form>
      </Host>
    </>
  );
}
