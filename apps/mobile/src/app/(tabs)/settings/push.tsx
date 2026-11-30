/**
 * Settings → Push Notifications (under This Device): the active account's push subscriptions
 * on this phone. Turning the first one on asks for permission and registers this phone
 * (push.ts); each change saves the whole set.
 * The Time Sensitive events are this phone's: a change is stored here and registered again
 * with every signed-in account.
 */
import { useMemo } from 'react';
import * as Notifications from 'expo-notifications';
import { Alert } from 'react-native';
import { ApiHttpError, type ApiClient } from '@wingbeat/core/api/client';
import { getPushSubscriptions, setPushSubscriptions, type TrackerPushEvent } from '@wingbeat/core/api/push';
import { activeTrackers } from '@wingbeat/core/live';
import { useAccounts } from '@/lib/accounts-context';
import { openAppSettings } from '@/lib/app-settings';
import { useBootstrap } from '@/lib/bootstrap-context';
import { EmptyState } from '@/lib/empty-state';
import { NotificationSettings } from '@/lib/notification-settings';
import { Placeholder } from '@/lib/placeholder';
import { parseTimeSensitive, TIME_SENSITIVE_KEY } from '@/lib/prefs';
import { askPushPermission, registerThisDevice } from '@/lib/push';
import { setSubscribed, type Subscription } from '@/lib/push-route';
import { useStoredState } from '@/lib/stored-state';
import { useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

// A server from before app push answers 404: 'unsupported'.
const loadSubscriptions = (client: ApiClient) => getPushSubscriptions(client).then(
  (r) => r.subscriptions,
  (err) => {
    if (err instanceof ApiHttpError && err.status === 404) return 'unsupported' as const;
    throw err;
  },
);

export default function PushNotificationsScreen() {
  const { client, signedInClients } = useAccounts();
  const [timeSensitive, setTimeSensitive] = useStoredState(TIME_SENSITIVE_KEY, parseTimeSensitive);
  const { bootstrap } = useBootstrap();
  const loaded = useLoaded(loadSubscriptions);
  const [busy, run] = useBusy();

  const trackers = useMemo(
    () => activeTrackers(bootstrap?.trackers ?? []).map((tr) => ({ id: tr.id, label: tr.assigned_aircraft || tr.name })),
    [bootstrap],
  );

  const subs = loaded.data;
  if (subs === 'unsupported') {
    return <EmptyState title="Not on This Server" systemImage="bell.slash" description="This server doesn’t send app notifications yet." />;
  }
  if (!client) return <Placeholder />;
  if (!subs) return <Placeholder text={loaded.failed ? `Couldn’t load notifications: ${loaded.failed}` : undefined} />;

  const change = (sub: Subscription, on: boolean) => run('Couldn’t save notifications', async () => {
    if (on) {
      if (await askPushPermission() === 'denied') {
        Alert.alert('Notifications are off', 'Turn on notifications for Wingbeat in the Settings app.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: openAppSettings },
        ]);
        return;
      }
      await registerThisDevice(client);
    }
    await setPushSubscriptions(client, { subscriptions: setSubscribed(subs, sub, on) });
    await loaded.reload();
  });

  const changeTimeSensitive = (event: TrackerPushEvent, on: boolean) => {
    if (busy) return;
    const before = timeSensitive;
    const next = parseTimeSensitive(on ? [...timeSensitive, event] : timeSensitive.filter((e) => e !== event));
    setTimeSensitive(next);
    return run('Couldn’t save notifications', async () => {
      try {
        // Without permission there's no registration to update; the first one sends it.
        if (!(await Notifications.getPermissionsAsync()).granted) return;
        await Promise.all((await signedInClients()).map((c) => registerThisDevice(c, next)));
      } catch (err) {
        setTimeSensitive(before);
        throw err;
      }
    });
  };

  return (
    <NotificationSettings trackers={trackers} subscriptions={subs} timeSensitive={timeSensitive} busy={busy}
      onChange={change} onTimeSensitiveChange={changeTimeSensitive} />
  );
}
