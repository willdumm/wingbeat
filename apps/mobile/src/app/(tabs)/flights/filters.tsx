import { Stack, useRouter } from 'expo-router';
import { DatePicker, Form, Host, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { emptyFilterState } from '@wingbeat/core/filters';
import { activeTrackers } from '@wingbeat/core/live';
import { ChoicePicker, ToggleSection } from '@/lib/choice-list';
import { dateOfDayKey, dayKeyOfDate } from '@/lib/date-pickers';
import { useFlightFilter } from '@/lib/flight-filter-context';
import { customDateRange, DATE_PRESETS, filterChoices, toggled, type DatePresetId } from '@/lib/flights';
import { Placeholder } from '@/lib/placeholder';
import { useFlightsTab } from '@/lib/use-flights-tab';
import { nowSeconds } from '@/lib/use-now';

const DATE_CHOICES = DATE_PRESETS.map((p) => ({ value: p.id, label: p.label }));

/**
 * The filter sheet: a date preset (Custom: From and To), and any of the aircraft, pilots and
 * trackers (none: all). An admin can also list the removed flights, to restore one.
 */
export default function FlightFiltersScreen() {
  const router = useRouter();
  const tab = useFlightsTab();
  const { filter, setFilter, preset, setPreset, showRemoved, setShowRemoved } = useFlightFilter();
  if (!tab.ready) return <Placeholder />;
  const { bootstrap, tz } = tab;
  // Custom starts from the range the preset showed.
  const pickPreset = (p: DatePresetId) => {
    if (p === 'custom' && preset !== 'custom') setFilter({ ...filter, ...customDateRange(tz, nowSeconds(), preset) });
    setPreset(p);
  };
  const choices = filterChoices(tab.flights, {
    trackers: activeTrackers(bootstrap.trackers),
    pilots: bootstrap.pilots,
    aircraft: bootstrap.aircraft,
  });
  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button onPress={() => { setFilter(emptyFilterState()); setPreset('all'); }}>Clear</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button variant="done" onPress={() => router.back()}>Done</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form>
          <Section>
            <ChoicePicker label="Date" choices={DATE_CHOICES} value={preset} onChange={pickPreset} />
            {preset === 'custom' && filter.dateFrom && filter.dateTo && (
              <>
                <DatePicker title="From" selection={dateOfDayKey(filter.dateFrom)} range={{ end: dateOfDayKey(filter.dateTo) }}
                  displayedComponents={['date']} onDateChange={(d) => setFilter({ ...filter, dateFrom: dayKeyOfDate(d) })} />
                <DatePicker title="To" selection={dateOfDayKey(filter.dateTo)} range={{ start: dateOfDayKey(filter.dateFrom) }}
                  displayedComponents={['date']} onDateChange={(d) => setFilter({ ...filter, dateTo: dayKeyOfDate(d) })} />
              </>
            )}
          </Section>
          {choices.aircraft.length > 1 && (
            <ToggleSection title="Aircraft" choices={choices.aircraft} isOn={(v) => filter.aircraftTails.includes(v)}
              onToggle={(v) => setFilter({ ...filter, aircraftTails: toggled(filter.aircraftTails, v) })} />
          )}
          {choices.pilots.length > 1 && (
            <ToggleSection title="Pilots" choices={choices.pilots} isOn={(v) => filter.pilotIds.includes(v)}
              onToggle={(v) => setFilter({ ...filter, pilotIds: toggled(filter.pilotIds, v) })} />
          )}
          {choices.trackers.length > 1 && (
            <ToggleSection title="Trackers" choices={choices.trackers} isOn={(v) => filter.trackerIds.includes(v)}
              onToggle={(v) => setFilter({ ...filter, trackerIds: toggled(filter.trackerIds, v) })} />
          )}
          {tab.isAdmin && (
            <Section footer={<Text>Removed flights are hidden everywhere else. Tap one in the list to restore it.</Text>}>
              <Toggle label="Show Removed Flights" isOn={showRemoved} onIsOnChange={setShowRemoved} />
            </Section>
          )}
        </Form>
      </Host>
    </>
  );
}
