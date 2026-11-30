/**
 * Settings → Aircraft → an aircraft → a maintenance item (params tail, id; no id: Add
 * Maintenance Item), an admin's form for the web's schedule item fields: its name, its kind
 * (when adding; Hobbs, tach or calendar), the interval in hours or months, and when it was
 * last done: the meter reading then, or the day, in the operator's timezone (off: not set).
 * Core's maintenanceItemFields/Problem/Item/Request decide what's saved, as on the web.
 */
import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { DatePicker, Form, Host, Section, Text, TextField, Toggle, useNativeState } from '@expo/ui/swift-ui';
import { disabled, keyboardType } from '@expo/ui/swift-ui/modifiers';
import type { Aircraft } from '@wingbeat/core/api/aircraft';
import {
  MAINTENANCE_SCHEDULE_TYPES, isMeterItem, maintenanceItem, maintenanceItemFields, maintenanceItemId, maintenanceItemProblem,
  maintenanceItemRequest, type MaintenanceItem, type MaintenanceItemFields,
} from '@wingbeat/core/maintenance';
import { unixToTzDateStr } from '@wingbeat/core/time';
import { useAircraftActions } from '@/lib/aircraft-actions';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { dateOfDayKey, dayKeyOfDate } from '@/lib/date-pickers';
import { Placeholder } from '@/lib/placeholder';
import { stringParam } from '@/lib/route-params';
import { useBusy } from '@/lib/use-busy';
import { nowSeconds } from '@/lib/use-now';

export default function MaintenanceItemScreen() {
  const params = useLocalSearchParams<{ tail?: string; id?: string }>();
  const tail = stringParam(params.tail);
  const id = stringParam(params.id);
  const { bootstrap } = useBootstrap();
  if (!bootstrap?.instance) return <Placeholder />;
  if (bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can edit the maintenance schedule." />;
  const aircraft = bootstrap.aircraft.find((a) => a.tail_number === tail);
  if (!aircraft) return <Placeholder text="This aircraft isn’t on the server any more." />;
  const item = id == null ? undefined : aircraft.maintenance_schedule?.find((it) => it.id === id);
  if (id != null && !item) return <Placeholder text="This maintenance item isn’t on the server any more." />;
  return <ItemForm aircraft={aircraft} item={item} tz={bootstrap.instance.timezone} />;
}

const KIND_CHOICES = MAINTENANCE_SCHEDULE_TYPES.map(({ value, label }) => ({ value, label }));

type Kind = 'meter' | 'calendar';
type Typed = Pick<MaintenanceItemFields, 'interval' | 'last_done'>;
const kindOf = (type: MaintenanceItem['schedule_type']): Kind => (isMeterItem(type) ? 'meter' : 'calendar');

function ItemForm({ aircraft, item, tz }: { aircraft: Aircraft; item?: MaintenanceItem; tz: string }) {
  const router = useRouter();
  const [busy, run] = useBusy();
  const { update } = useAircraftActions(run);
  const [initial] = useState(() => maintenanceItemFields(tz, item));
  // The interval and last done as typed for each kind, so switching the kind while adding
  // doesn't turn 100 hours into 100 months.
  const [typed, setTyped] = useState<Record<Kind, Typed>>(() => {
    const blank = { interval: '', last_done: '' };
    return { meter: blank, calendar: blank, [kindOf(initial.schedule_type)]: { interval: initial.interval, last_done: initial.last_done } };
  });
  const nameField = useNativeState(initial.name);
  const hoursField = useNativeState(typed.meter.interval);
  const monthsField = useNativeState(typed.calendar.interval);
  const readingField = useNativeState(typed.meter.last_done);
  const [name, setName] = useState(initial.name);
  const [type, setType] = useState(initial.schedule_type);
  // The calendar day the picker shows, kept while Set a Date is off so it comes back.
  const [pickedDay, setPickedDay] = useState(typed.calendar.last_done);
  // The problem shows once something's changed, not on a blank new form.
  const [touched, setTouched] = useState(false);
  // One id per form, so a second tap on Add, or a retry, saves the same item.
  const [id] = useState(() => item?.id ?? maintenanceItemId());

  const kind = kindOf(type);
  const fields: MaintenanceItemFields = { name, schedule_type: type, ...typed[kind] };
  const problem = maintenanceItemProblem(fields);
  const shownProblem = touched ? problem : null;
  const edit = (k: Kind, patch: Partial<Typed>) => {
    setTouched(true);
    setTyped((t) => ({ ...t, [k]: { ...t[k], ...patch } }));
  };
  const setDay = (day: string) => {
    setPickedDay(day);
    edit('calendar', { last_done: day });
  };

  const submit = () => !problem && run(item ? 'Couldn’t save the maintenance item' : 'Couldn’t add the maintenance item', async () => {
    await update(aircraft, maintenanceItemRequest(aircraft.maintenance_schedule, maintenanceItem(tz, fields, item ?? { id })));
    router.back();
  });

  const lastDay = typed.calendar.last_done;
  return (
    <>
      <Stack.Screen options={{ title: item ? 'Maintenance Item' : 'New Maintenance Item' }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button disabled={busy} onPress={() => router.back()}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" disabled={busy || !!problem} onPress={submit}>{item ? 'Save' : 'Add'}</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Name">
            <TextField text={nameField} placeholder="e.g. Oil Change" onTextChange={(v) => { setTouched(true); setName(v); }} />
          </Section>
          {!item && (
            <Section>
              <ChoicePicker label="Schedule Type" style="segmented" choices={KIND_CHOICES} value={type} onChange={setType} />
            </Section>
          )}
          {kind === 'calendar' ? (
            <Section title="Interval (Months)">
              <TextField text={monthsField} placeholder="e.g. 12" onTextChange={(v) => edit('calendar', { interval: v })}
                modifiers={[keyboardType('ascii-capable-number-pad')]} />
            </Section>
          ) : (
            <Section title="Interval (Hours)">
              <TextField text={hoursField} placeholder="e.g. 50" onTextChange={(v) => edit('meter', { interval: v })}
                modifiers={[keyboardType('decimal-pad')]} />
            </Section>
          )}
          {kind === 'calendar' ? (
            <Section title="Last Done"
              footer={<Text>{[shownProblem, `In the operator’s timezone (${tz}).`].filter(Boolean).join(' ')}</Text>}>
              <Toggle label="Set a Date" isOn={lastDay !== ''}
                onIsOnChange={(on) => setDay(on ? pickedDay || unixToTzDateStr(tz, nowSeconds()) : '')} />
              {lastDay !== '' && (
                <DatePicker title="Date" selection={dateOfDayKey(lastDay)} displayedComponents={['date']}
                  onDateChange={(d) => setDay(dayKeyOfDate(d))} />
              )}
            </Section>
          ) : (
            <Section title="Last Done At" footer={shownProblem ? <Text>{shownProblem}</Text> : undefined}>
              <TextField text={readingField} placeholder="Meter reading at last service" onTextChange={(v) => edit('meter', { last_done: v })}
                modifiers={[keyboardType('decimal-pad')]} />
            </Section>
          )}
        </Form>
      </Host>
    </>
  );
}
