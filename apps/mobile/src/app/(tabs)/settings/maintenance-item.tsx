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
  MAINTENANCE_SCHEDULE_TYPES, maintenanceItem, maintenanceItemFields, maintenanceItemId, maintenanceItemProblem,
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

const isCalendar = (type: MaintenanceItem['schedule_type']) => type === 'calendar';

function ItemForm({ aircraft, item, tz }: { aircraft: Aircraft; item?: MaintenanceItem; tz: string }) {
  const router = useRouter();
  const [busy, run] = useBusy();
  const { send } = useAircraftActions(run);
  const initial = maintenanceItemFields(tz, item);
  const meterAtFirst = !isCalendar(initial.schedule_type);
  // A meter item's and a calendar item's interval and last done are kept apart, so switching
  // the kind while adding doesn't turn 100 hours into 100 months.
  const nameField = useNativeState(initial.name);
  const hoursField = useNativeState(meterAtFirst ? initial.interval : '');
  const monthsField = useNativeState(meterAtFirst ? '' : initial.interval);
  const readingField = useNativeState(meterAtFirst ? initial.last_done : '');
  const [name, setName] = useState(initial.name);
  const [type, setType] = useState(initial.schedule_type);
  const [hours, setHours] = useState(meterAtFirst ? initial.interval : '');
  const [months, setMonths] = useState(meterAtFirst ? '' : initial.interval);
  const [reading, setReading] = useState(meterAtFirst ? initial.last_done : '');
  // A calendar item's last day (YYYY-MM-DD), or '' for not set.
  const [day, setDay] = useState(meterAtFirst ? '' : initial.last_done);

  const calendar = isCalendar(type);
  const fields: MaintenanceItemFields = calendar
    ? { name, schedule_type: type, interval: months, last_done: day }
    : { name, schedule_type: type, interval: hours, last_done: reading };
  const problem = maintenanceItemProblem(fields);

  const submit = () => !problem && run(item ? 'Couldn’t save the maintenance item' : 'Couldn’t add the maintenance item', async () => {
    const saved = maintenanceItem(tz, fields, item ?? { id: maintenanceItemId() });
    await send(aircraft, maintenanceItemRequest(aircraft.maintenance_schedule, saved));
    router.back();
  });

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
            <TextField text={nameField} placeholder="e.g. Oil change" onTextChange={setName} />
          </Section>
          {!item && (
            <Section>
              <ChoicePicker label="Schedule Type" style="segmented" choices={KIND_CHOICES} value={type} onChange={setType} />
            </Section>
          )}
          {calendar ? (
            <Section title="Interval (Months)">
              <TextField text={monthsField} placeholder="e.g. 12" onTextChange={setMonths}
                modifiers={[keyboardType('ascii-capable-number-pad')]} />
            </Section>
          ) : (
            <Section title="Interval (Hours)">
              <TextField text={hoursField} placeholder="e.g. 50" onTextChange={setHours}
                modifiers={[keyboardType('decimal-pad')]} />
            </Section>
          )}
          {calendar ? (
            <Section title="Last Done" footer={<Text>{problem ?? `In the operator’s timezone (${tz}).`}</Text>}>
              <Toggle label="Date Set" isOn={day !== ''}
                onIsOnChange={(on) => setDay(on ? unixToTzDateStr(tz, Math.floor(Date.now() / 1000)) : '')} />
              {day !== '' && (
                <DatePicker title="Date" selection={dateOfDayKey(day)} displayedComponents={['date']}
                  onDateChange={(d) => setDay(dayKeyOfDate(d))} />
              )}
            </Section>
          ) : (
            <Section title="Last Done At" footer={problem ? <Text>{problem}</Text> : undefined}>
              <TextField text={readingField} placeholder="Meter reading at last service" onTextChange={setReading}
                modifiers={[keyboardType('decimal-pad')]} />
            </Section>
          )}
        </Form>
      </Host>
    </>
  );
}
