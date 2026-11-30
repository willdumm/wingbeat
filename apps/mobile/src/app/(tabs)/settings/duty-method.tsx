/**
 * Settings → Duty Limits' method form (a modal; params date, the entry to edit, or none for a
 * new one, and base, the history id the list was shown as of): the method and the date it
 * applies from, filled as the web's (core's dutyMethodFields). Save sends core's
 * dutyMethodRequest, asking first when another entry has that date (dutyMethodReplaceQuestion),
 * as of base: a change another admin made since the list was shown is refused, and shown as
 * soon as the form opens, with Reload, which fills the form again as of now.
 */
import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { DatePicker, Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { ApiHttpError } from '@wingbeat/core/api/client';
import { getDutyMethods, putDutyMethod } from '@wingbeat/core/api/duty';
import { DUTY_METHOD_HISTORY_REF } from '@wingbeat/core/edit-history';
import { DUTY_METHOD_CHOICES, dutyMethodFields, dutyMethodReplaceQuestion, dutyMethodRequest, type DutyMethodFields } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { dateOfDayKey, dayKeyOfDate } from '@/lib/date-pickers';
import { alertEditConflict, useLastEdit } from '@/lib/edit-conflict';
import { Placeholder } from '@/lib/placeholder';
import { dayParam, intParam } from '@/lib/route-params';
import { useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

const SAVE_FAILED = 'Couldn’t save the duty method';

export default function DutyMethodScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const date = dayParam(params.date);
  const listBase = useRef(intParam(params.base));
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const admin = bootstrap?.me.role === 'admin';
  const methods = useLoaded(admin ? getDutyMethods : null);
  const [fields, setFields] = useState<DutyMethodFields | null>(null);
  const [base, setBase] = useState(0);
  const tz = bootstrap?.instance?.timezone ?? '';
  const editing = methods.data?.methods.find((m) => m.effective_date === date) ?? null;

  // Filled once the list loads, as of the list page's history id (so a change since it was
  // shown is a conflict), and again as of now after a Reload.
  useEffect(() => {
    if (!methods.data || !tz) return;
    setFields(dutyMethodFields(tz, Math.floor(Date.now() / 1000), methods.data.methods, editing));
    setBase(listBase.current ?? methods.data.last_history_id);
    listBase.current = null;
  }, [methods.data, tz]);
  useLastEdit(tz, fields ? DUTY_METHOD_HISTORY_REF : null, base, (h) => alertEditConflict(tz, h, methods.reload));

  const cancel = (
    <Stack.Toolbar placement="left">
      <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
  const placeholder = (text?: string) => <>{cancel}<Placeholder text={text} /></>;
  if (!bootstrap?.instance || !client) return placeholder();
  if (!admin) return placeholder('Only an admin can change the duty limits.');
  if (methods.failed && !methods.data) return placeholder(`Couldn’t load the duty method: ${methods.failed}`);
  if (!methods.data || !fields) return placeholder();
  if (date && !editing) return placeholder('This entry isn’t on the server any more.');
  const entries = methods.data.methods;

  const write = (body: ReturnType<typeof dutyMethodRequest> & object) => run(SAVE_FAILED, async () => {
    try {
      await putDutyMethod(client, body);
    } catch (err) {
      if (!(err instanceof ApiHttpError && err.conflict)) throw err;
      alertEditConflict(tz, err.conflict, methods.reload);
      return;
    }
    router.back();
  });
  const save = () => {
    const body = dutyMethodRequest(fields, editing, base);
    if (typeof body === 'string') { Alert.alert('Can’t Save', body); return; }
    const ask = dutyMethodReplaceQuestion(entries, editing, fields.from);
    if (!ask) { write(body); return; }
    Alert.alert('Replace the Entry?', ask, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: () => write(body) },
    ]);
  };

  return (
    <>
      {cancel}
      <Stack.Screen options={{ title: editing ? 'Edit Entry' : 'Duty Method' }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy} onPress={save}>Save</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Method">
            <ChoicePicker label="Method" value={fields.method} choices={DUTY_METHOD_CHOICES}
              onChange={(method) => setFields({ ...fields, method })} />
          </Section>
          <Section footer={<Text>{editing
            ? 'A new date moves the entry. To change the method from a date on, add an entry instead.'
            : 'Past days keep the method in force then.'}</Text>}>
            <DatePicker title="Effective From" selection={dateOfDayKey(fields.from)} displayedComponents={['date']}
              onDateChange={(d) => setFields({ ...fields, from: dayKeyOfDate(d) })} />
          </Section>
        </Form>
      </Host>
    </>
  );
}
