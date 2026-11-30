import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { clearDutyDays, putDutyDays } from '@wingbeat/core/api/duty';
import { dutyDayKeys, dutyDefaultHint, dutyDefaultOn, dutyRestHint, dutySaveConfirmText } from '@wingbeat/core/duty';
import { dutyDayHistoryRef } from '@wingbeat/core/edit-history';
import { useAccounts } from '@/lib/accounts-context';
import { useDutyTab } from '@/lib/duty-tab';
import { alertEditConflict, useLastEdit, withConflict } from '@/lib/edit-conflict';
import { dutyDayFormOf, dutyDayRequest, dutyDaysRecorded, dutyTimesSuggested, type DutyDayForm } from '@/lib/duty';
import { DutyDayFields } from '@/lib/duty-day-form';
import { ModalCancel, ModalPlaceholder } from '@/lib/placeholder';
import { dayParam, intParam } from '@/lib/route-params';
import { askConfirm, useBusy } from '@/lib/use-busy';
import { useDutyLog } from '@/lib/use-duty-log';
import { useFlightsTab } from '@/lib/use-flights-tab';

/**
 * An admin's plan or edit of a pilot's day (the web's "Duty or rest" form: PUT
 * /api/duty-days/:pilot, or its clear), from a day of the Duty tab, an Upcoming row or the
 * header's +. A Through date applies it to every day of a range, in one request. Add Flight
 * swaps the form for the flight form (flight.tsx) on its date.
 *
 * The form is filled from the pilot's log, again when it's refetched while unchanged. A
 * save sends what the log was as of (base_history_id), so a change another admin made
 * since is refused, and the Alert offers to reload. The day's history, under the note, shows
 * such a change as soon as the form opens (or moves to another date).
 */
export default function DutyDayScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ pilot: string; date: string }>();
  const pilotId = intParam(params.pilot);
  const date = dayParam(params.date);
  const { client } = useAccounts();
  const tab = useFlightsTab();
  const dutyTab = useDutyTab();
  const { log, failed, reload } = useDutyLog(pilotId);
  const [form, setForm] = useState<DutyDayForm | null>(null);
  // The log's history id the form was filled as of, and a count of the fills (which resets
  // the note field).
  const [base, setBase] = useState(0);
  const [fill, setFill] = useState(0);
  const [changed, setChanged] = useState(false);
  const [saving, run] = useBusy();
  // Once a write has gone through, the form stays disabled while it closes: a second Save
  // in the dismissal would write again.
  const [closing, setClosing] = useState(false);
  const busy = saving || closing;

  const refill = (from: string, through: string | null) => {
    if (!log) return;
    setForm(dutyDayFormOf(log, from, through));
    setBase(log.last_history_id);
    setFill((n) => n + 1);
  };
  useEffect(() => {
    const from = form?.from ?? date;
    if (log && from && (!form || (!changed && log.last_history_id !== base))) refill(from, form?.through ?? null);
  }, [log?.last_history_id]);
  const reloadForm = () => { setChanged(false); reload(); };
  const tz = tab.ready ? tab.tz : '';
  const lastEdit = useLastEdit(tz, form && pilotId != null ? dutyDayHistoryRef(pilotId, form.from) : null, base,
    (h) => alertEditConflict(tz, h, reloadForm));

  // Before any placeholder, so there's always a way out.
  const cancel = <ModalCancel disabled={busy} />;
  const placeholder = (text?: string) => <ModalPlaceholder text={text} />;
  if (!tab.ready || !client) return placeholder();
  if (!tab.isAdmin) return placeholder('Only an admin can edit the duty log.');
  if (pilotId == null || !date) return placeholder('This link doesn’t name a pilot and a day.');
  if (!log && failed) return placeholder('Couldn’t load the duty records.');
  if (!log || !form) return placeholder();

  const edit = (patch: Partial<DutyDayForm>) => {
    setChanged(true);
    setForm((f) => (f ? { ...f, ...patch } : f));
  };
  const record = log.days.find((d) => d.date === form.from) ?? null;
  const def = dutyDefaultOn(log.default_duties, form.from);
  const hint = form.rest ? dutyRestHint(tz, record) : !form.times && def ? dutyDefaultHint(def) : null;

  // Runs a write, then refetches the log (the Duty tab refetches too when it's shown again).
  const write = (fn: () => Promise<unknown>, failed: string) => run(failed, async () => {
    if (!await withConflict(tz, reloadForm, fn)) return;
    await reload();
    setClosing(true);
    router.back();
  });

  const save = async () => {
    const req = dutyDayRequest(form);
    if (typeof req === 'string') { Alert.alert('Can’t Save', req); return; }
    const ask = dutySaveConfirmText(tz, log.days, req.keys, req.body);
    if (ask && !await askConfirm('Replace Records?', ask, 'Save', true)) return;
    await write(() => putDutyDays(client, pilotId, { ...req.body, base_history_id: base }), 'Couldn’t save');
  };
  const clear = async () => {
    const keys = dutyDayKeys(form.from, form.through ?? '');
    if (typeof keys === 'string') { Alert.alert('Can’t Clear', keys); return; }
    if (keys.length > 1 && !await askConfirm('Clear Days?', 'Clear duty, rest and notes for all ' + keys.length + ' days?', 'Clear', true)) return;
    await write(() => clearDutyDays(client, pilotId, { dates: keys, base_history_id: base }), 'Couldn’t clear');
  };

  return (
    <>
      {cancel}
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={save}>{busy ? 'Saving…' : 'Save'}</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <DutyDayFields
        form={form}
        fill={fill}
        onChange={edit}
        onFrom={(from) => refill(from, form.through == null ? null : form.through < from ? from : form.through)}
        onTimes={(on) => edit({ times: on ? dutyTimesSuggested(log, form.from) : null })}
        hint={hint}
        lastEdit={lastEdit}
        onAddFlight={() => router.replace({ pathname: `${dutyTab.base}/flight`, params: { pilot: String(pilotId), date: form.from } })}
        onClear={dutyDaysRecorded(log, form) && !busy ? clear : null}
      />
    </>
  );
}
