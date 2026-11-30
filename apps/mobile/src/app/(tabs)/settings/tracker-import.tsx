/**
 * Settings → Trackers → Import History (params id), an admin's modal for the web's tracker
 * history import: from a date (a year back to start, as the web's), a month at a time, then
 * labeling the imported flights' origins and destinations, with a live status line (core's
 * runTrackerImport, as the web's). An import that added positions clears the flight cache
 * (flights-context's clearCache, as the web's), so they're downloaded. It runs while the
 * modal is open, and stops when it's closed, as the web's does when its form is.
 */
import { useEffect, useRef, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Button, DatePicker, Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import type { ApiClient } from '@wingbeat/core/api/client';
import { geocodeTracker, importTrackerHistory, type Tracker } from '@wingbeat/core/api/trackers';
import { importDefaultFrom, importWindows, runTrackerImport, TRACKER_IMPORT_ABOUT, trackerImportWarning } from '@wingbeat/core/settings';
import { unixToTzDateStr } from '@wingbeat/core/time';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { dateOfDayKey, dayKeyOfDate } from '@/lib/date-pickers';
import { useFlights } from '@/lib/flights-context';
import { Placeholder } from '@/lib/placeholder';
import { useIntParam } from '@/lib/route-params';
import { useNow } from '@/lib/use-now';

export default function TrackerImportScreen() {
  const id = useIntParam('id');
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can import a tracker’s history." />;
  const tracker = bootstrap.trackers.find((t) => t.id === id && !t.deleted);
  if (!tracker) return <Placeholder text="This tracker isn’t on the server any more." />;
  const warning = trackerImportWarning(tracker, { aircraft: bootstrap.aircraft, pilots: bootstrap.pilots });
  return <ImportForm client={client} tracker={tracker} tz={bootstrap.instance.timezone} warning={warning} />;
}

function ImportForm({ client, tracker, tz, warning }: { client: ApiClient; tracker: Tracker; tz: string; warning: string | null }) {
  const router = useRouter();
  const { clearCache } = useFlights();
  const now = useNow(60_000);
  const [from, setFrom] = useState(() => importDefaultFrom(tz, now));
  const [status, setStatus] = useState('');
  const [running, setRunning] = useState(false);
  // running is state, so a second tap before it renders would start a second run.
  const started = useRef(false);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => { closed.current = true; };
  }, []);

  const start = async () => {
    if (started.current) return;
    started.current = true;
    setRunning(true);
    try {
      const resumeFrom = await runTrackerImport(importWindows(tz, Math.floor(Date.now() / 1000), from), {
        importWindow: (w) => importTrackerHistory(client, tracker.id, w.d1, w.d2),
        clearCache,
        geocode: () => geocodeTracker(client, tracker.id),
        wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        cancelled: () => closed.current,
        status: setStatus,
      });
      if (resumeFrom && !closed.current) setFrom(resumeFrom);
    } finally {
      started.current = false;
      if (!closed.current) setRunning(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Import History' }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>Done</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form>
          {!!warning && <Section><Text>{warning}</Text></Section>}
          <Section title={tracker.name} footer={<Text>{TRACKER_IMPORT_ABOUT}</Text>}>
            <DatePicker title="Import From" selection={dateOfDayKey(from)} range={{ end: dateOfDayKey(unixToTzDateStr(tz, now)) }}
              displayedComponents={['date']} onDateChange={(d) => setFrom(dayKeyOfDate(d))} modifiers={[disabled(running)]} />
            <Button label="Import" systemImage="square.and.arrow.down" modifiers={[disabled(running)]} onPress={start} />
          </Section>
          {!!status && <Section title="Status"><Text>{status}</Text></Section>}
        </Form>
      </Host>
    </>
  );
}
