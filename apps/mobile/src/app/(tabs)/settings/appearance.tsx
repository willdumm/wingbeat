/**
 * Settings → Appearance (under This Device): the theme, whether the tab bar shows Duty for
 * the active account (duty-tab.ts), and the web's Map colors: each raster basemap's
 * saturation, contrast and brightness on this phone, kept per account (prefs.ts) and drawn
 * by every map (live-map.tsx) as soon as a slider moves.
 */
import { useState } from 'react';
import { Button, DisclosureGroup, Form, HStack, Host, Section, Slider, Spacer, Text, Toggle, VStack } from '@expo/ui/swift-ui';
import { monospacedDigit } from '@expo/ui/swift-ui/modifiers';
import {
  availableBasemaps, colorCorrectedBasemaps, MAP_COLOR_CHANNELS, MAP_COLOR_DEFAULT, MAP_COLOR_RANGE, MAP_COLOR_STEP,
  mapColorOf, mapColorPercent, mapColorsAbout, parseMapColors, withMapColor, type MapBasemap, type MapColor,
} from '@wingbeat/core/map-style';
import type { Account } from '@/lib/accounts';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { useDutyTab } from '@/lib/duty-tab';
import { accountPrefKey, THEME_CHOICES } from '@/lib/prefs';
import { useStoredState } from '@/lib/stored-state';
import { useThemeChoice } from '@/lib/theme';

/** A basemap's disclosure: a slider per channel, with its value, and Reset to Default. */
function MapColorRow({ basemap, color, open, onOpen, onChange }: {
  basemap: MapBasemap;
  color: MapColor;
  open: boolean;
  onOpen: (open: boolean) => void;
  onChange: (change: Partial<MapColor>) => void;
}) {
  return (
    <DisclosureGroup isExpanded={open} onIsExpandedChange={onOpen}>
      <DisclosureGroup.Label><Text>{basemap.label}</Text></DisclosureGroup.Label>
      {MAP_COLOR_CHANNELS.map((ch) => (
        <VStack key={ch.id} alignment="leading">
          <HStack>
            <Text>{ch.label}</Text>
            <Spacer />
            <Text modifiers={[monospacedDigit()]}>{mapColorPercent(color[ch.id])}</Text>
          </HStack>
          <Slider value={color[ch.id]} min={MAP_COLOR_RANGE[0]} max={MAP_COLOR_RANGE[1]} step={MAP_COLOR_STEP}
            onValueChange={(v) => onChange({ [ch.id]: v })} />
        </VStack>
      ))}
      <Button label="Reset to Default" onPress={() => onChange(MAP_COLOR_DEFAULT)} />
    </DisclosureGroup>
  );
}

function MapColorsSection({ account }: { account: Account }) {
  const { bootstrap } = useBootstrap();
  const [colors, setColors] = useStoredState(accountPrefKey(account.host, account.user.id, 'map-colors'), parseMapColors);
  const [open, setOpen] = useState<string[]>([]);
  const basemaps = colorCorrectedBasemaps(availableBasemaps(bootstrap));
  if (!basemaps.length) return null;

  return (
    <Section title="Map Colors" footer={<Text>{mapColorsAbout('Map Content')}</Text>}>
      {basemaps.map((b) => (
        <MapColorRow key={b.id} basemap={b} color={mapColorOf(colors, b.id)} open={open.includes(b.id)}
          onOpen={(isOpen) => setOpen((ids) => (isOpen ? [...ids, b.id] : ids.filter((id) => id !== b.id)))}
          onChange={(change) => setColors((all) => withMapColor(all, b.id, change))} />
      ))}
    </Section>
  );
}

export default function AppearanceScreen() {
  const { active } = useAccounts();
  const [theme, setTheme] = useThemeChoice();
  const dutyTab = useDutyTab();

  return (
    <Host style={{ flex: 1 }}>
      <Form>
        <Section footer={<Text>System follows this phone’s light or dark setting.</Text>}>
          <ChoicePicker label="Theme" choices={THEME_CHOICES} value={theme} onChange={setTheme} style="segmented" />
        </Section>
        {active && !active.signedOut && (
          <Section title="Tab Bar" footer={<Text>{`For ${active.user.name} on ${active.host}. While it’s hidden, the duty log is in Settings.`}</Text>}>
            <Toggle label="Show Duty" isOn={dutyTab.shown} onIsOnChange={dutyTab.setShown} />
          </Section>
        )}
        {active && !active.signedOut && <MapColorsSection account={active} />}
      </Form>
    </Host>
  );
}
