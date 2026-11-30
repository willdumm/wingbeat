/**
 * A pilot's default duty (a modal; params pilot), the web's "Default duty" form from the duty
 * log's line: the dated entries newest first (GET /api/duty-days's default_duties), each day
 * of the log using the one in force on it (core's dutyDefaultOn), and a form for a new entry
 * from today, or for the entry tapped (Edit; a new date moves it). Touch and hold, or a swipe,
 * removes one. Save sends core's defaultDutyRequest, asking first when another entry has that
 * date (defaultDutyReplaceQuestion).
 *
 * A save or removal sends the log's history id the form was filled as of, so a change another
 * admin made since is refused, and shown as soon as the form opens, with Reload. The form is
 * filled again whenever the log is refetched while it's unchanged, after a removal too. The
 * Settings pilot list's line follows (bootstrap's pilots). When the log can't be refetched
 * after a write, the form closes rather than send the next one as of the old log.
 */
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Button, ContextMenu, DatePicker, Form, Host, Section, SwipeActions, Text, Toggle } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { ApiHttpError } from '@wingbeat/core/api/client';
import { deleteDefaultDuty, putDefaultDuty } from '@wingbeat/core/api/duty';
import {
  DEFAULT_DUTY_ABOUT, defaultDutyFields, defaultDutyRemoveQuestion, defaultDutyReplaceQuestion, defaultDutyRequest,
  defaultDutyTimes, dutyDatedNewestFirst, dutyDatedWhen, type DefaultDuty, type DefaultDutyFields,
} from '@wingbeat/core/duty';
import { defaultDutyHistoryRef } from '@wingbeat/core/edit-history';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { dateOfDayKey, dateOfTime, dayKeyOfDate, timeOfDate } from '@/lib/date-pickers';
import { DetailRow } from '@/lib/detail-row';
import { dutyTimesSuggested } from '@/lib/duty';
import { alertEditConflict, useLastEdit } from '@/lib/edit-conflict';
import { Placeholder } from '@/lib/placeholder';
import { intParam } from '@/lib/route-params';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useDutyLog } from '@/lib/use-duty-log';
import { useFlightsTab } from '@/lib/use-flights-tab';

export default function DefaultDutyScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ pilot: string }>();
  const pilotId = intParam(params.pilot);
  const { client } = useAccounts();
  const { reload: reloadBootstrap } = useBootstrap();
  const tab = useFlightsTab();
  const { log, failed, reload } = useDutyLog(pilotId);
  const [busy, run] = useBusy();
  const [editing, setEditing] = useState<DefaultDuty | null>(null);
  const [fields, setFields] = useState<DefaultDutyFields | null>(null);
  // The log's history id the form was filled as of, and whether the user changed it since.
  const [base, setBase] = useState(0);
  const [changed, setChanged] = useState(false);
  const tz = tab.ready ? tab.tz : '';

  const fill = (entry: DefaultDuty | null) => {
    setEditing(entry);
    setFields(defaultDutyFields(tz, Math.floor(Date.now() / 1000), log?.default_duties ?? [], entry));
  };
  // Reads fields, changed and base as this render has them (the effect runs only for a new
  // log or timezone): the first fill, and a refill for a refetched log the user hasn't
  // changed the form since.
  useEffect(() => {
    if (!log || !tz || (fields && (changed || log.last_history_id === base))) return;
    fill(null);
    setBase(log.last_history_id);
  }, [log?.last_history_id, tz]);
  const reloadForm = () => { setChanged(false); reload(); };
  const lastEdit = useLastEdit(tz, fields && pilotId != null ? defaultDutyHistoryRef(pilotId) : null, base,
    (h) => alertEditConflict(tz, h, reloadForm));

  // Before any placeholder, so there's always a way out.
  const cancel = (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
  const placeholder = (text?: string) => <>{cancel}<Placeholder text={text} /></>;
  if (!tab.ready || !client) return placeholder();
  if (!tab.isAdmin) return placeholder('Only an admin can change a pilot’s default duty.');
  if (pilotId == null) return placeholder('This link doesn’t name a pilot.');
  if (!log && failed) return placeholder('Couldn’t load the duty records.');
  if (!log || !fields) return placeholder();
  const entries = dutyDatedNewestFirst(log.default_duties);

  const edit = (patch: Partial<DefaultDutyFields>) => {
    setChanged(true);
    setFields({ ...fields, ...patch });
  };
  const editEntry = (e: DefaultDuty) => {
    setChanged(true);
    fill(e);
  };
  // Runs a write as of base (a 409 offers to reload, from write itself), then refetches the
  // log, which fills the form again, and the pilot list. The form closes unless stay (a
  // removal), and after a write the log couldn't be refetched for.
  const write = async (fn: () => Promise<unknown>, stay: boolean): Promise<void> => {
    try {
      await fn();
    } catch (err) {
      if (!(err instanceof ApiHttpError && err.conflict)) throw err;
      alertEditConflict(tz, err.conflict, reloadForm);
      return;
    }
    setChanged(false);
    const [refetched] = await Promise.all([reload(), reloadBootstrap()]);
    if (!refetched) Alert.alert('Saved', 'Couldn’t load the duty records again. Pull down on the duty log to refresh it.');
    if (!stay || !refetched) router.back();
  };

  const remove = (e: DefaultDuty) => confirmDestructive(run, 'Remove Entry?', defaultDutyRemoveQuestion(entries, e), 'Remove',
    'Couldn’t remove the entry', () => write(() => deleteDefaultDuty(client, pilotId, e.effective_date, base), true));
  const save = () => {
    const body = defaultDutyRequest(fields, editing, base);
    if (typeof body === 'string') { Alert.alert('Can’t Save', body); return; }
    const send = () => run('Couldn’t save the default duty', () => write(() => putDefaultDuty(client, pilotId, body), false));
    const ask = defaultDutyReplaceQuestion(entries, editing, fields.from);
    if (!ask) { send(); return; }
    Alert.alert('Replace the Entry?', ask, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: send },
    ]);
  };

  const entryRow = (e: DefaultDuty) => {
    const removeButton = <Button role="destructive" label="Remove" systemImage="trash" onPress={() => remove(e)} />;
    return (
      <SwipeActions key={e.effective_date}>
        <ContextMenu>
          <ContextMenu.Items>
            <Button label="Edit" systemImage="pencil" onPress={() => editEntry(e)} />
            {removeButton}
          </ContextMenu.Items>
          <ContextMenu.Trigger>
            <Button onPress={() => editEntry(e)}>
              <DetailRow title={dutyDatedWhen(entries, e)} detail={defaultDutyTimes(e)} />
            </Button>
          </ContextMenu.Trigger>
        </ContextMenu>
        <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{removeButton}</SwipeActions.Actions>
      </SwipeActions>
    );
  };
  // The entry being edited is left out, as the web's list does.
  const shown = entries.filter((e) => e.effective_date !== editing?.effective_date);
  const { start, end } = fields;

  return (
    <>
      {cancel}
      <Stack.Screen options={{ title: editing ? 'Edit Entry' : 'Default Duty' }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={save}>Save</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          {shown.length > 0 && (
            <Section title="Entries" footer={<Text>Tap one to edit it; touch and hold or swipe to remove it.</Text>}>
              {shown.map(entryRow)}
            </Section>
          )}
          <Section title={editing ? 'Entry' : 'New Entry'}
            footer={<Text>{(editing ? 'A new date moves the entry. ' : 'Turn off Duty Times for no default from that date. ') +
              DEFAULT_DUTY_ABOUT + (lastEdit ? '\n\n' + lastEdit : '')}</Text>}>
            <DatePicker title="Effective From" selection={dateOfDayKey(fields.from)} displayedComponents={['date']}
              onDateChange={(d) => edit({ from: dayKeyOfDate(d) })} />
            <Toggle label="Duty Times" isOn={start != null}
              onIsOnChange={(on) => edit(on ? dutyTimesSuggested(log, fields.from) : { start: null, end: null })} />
            {start != null && end != null && (
              <>
                <DatePicker title="Start" selection={dateOfTime(start)} displayedComponents={['hourAndMinute']}
                  onDateChange={(d) => edit({ start: timeOfDate(d) })} />
                <DatePicker title="End" selection={dateOfTime(end)} displayedComponents={['hourAndMinute']}
                  onDateChange={(d) => edit({ end: timeOfDate(d) })} />
              </>
            )}
          </Section>
          {editing && (
            <Section>
              <Button label="New Entry Instead" onPress={() => fill(null)} />
            </Section>
          )}
        </Form>
      </Host>
    </>
  );
}
