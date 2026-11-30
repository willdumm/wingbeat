/**
 * Settings → Appearance (under This Device): the theme, whether the tab bar shows Duty for
 * the active account (duty-tab.ts), and the web's Map colors: each raster basemap's
 * saturation, contrast and brightness on this phone, kept per account (prefs.ts) and drawn
 * by every map (live-map.tsx) as soon as a slider moves.
 */
import { useState } from 'react';
import { Button, DisclosureGroup, Form, HStack, Host, Section, Slider, Spacer, Text, Toggle, VStack } from '@expo/ui/swift-ui';
import { disabled, monospacedDigit } from '@expo/ui/swift-ui/modifiers';
import {
  availableBasemaps, colorCorrectedBasemaps, isDefaultMapColor, MAP_COLOR_CHANNELS, MAP_COLOR_DEFAULT, MAP_COLOR_RANGE, MAP_COLOR_STEP,
  MAP_COLORS_ABOUT, mapColorOf, mapColorPercent, parseMapColors, withMapColor,
} from '@wingbeat/core/map-style';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { ChoicePicker } from '@/lib/choice-list';
import { useDutyTab } from '@/lib/duty-tab';
import { accountPrefKey, THEME_CHOICES } from '@/lib/prefs';
import { useStoredState } from '@/lib/stored-state';
import { useThemeChoice } from '@/lib/theme';

function MapColorsSection() {
  const { active } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [colors, setColors] = useStoredState(active ? accountPrefKey(active.host, active.user.id, 'map-colors') : null, parseMapColors);
  const [open, setOpen] = useState<string | null>(null);
  const basemaps = colorCorrectedBasemaps(availableBasemaps(bootstrap));
  if (!active || !basemaps.length) return null;

  return (
    <Section title="Map Colors" footer={<Text>{`${MAP_COLORS_ABOUT} For ${active.host}’s basemaps, which admins choose under Map Content.`}</Text>}>
      {basemaps.map((b) => {
        const color = mapColorOf(colors, b.id);
        return (
          <DisclosureGroup key={b.id} isExpanded={open === b.id} onIsExpandedChange={(isOpen) => setOpen(isOpen ? b.id : null)}>
            <DisclosureGroup.Label><Text>{b.label}</Text></DisclosureGroup.Label>
            {MAP_COLOR_CHANNELS.map((ch) => (
              <VStack key={ch.id} alignment="leading">
                <HStack>
                  <Text>{ch.label}</Text>
                  <Spacer />
                  <Text modifiers={[monospacedDigit()]}>{mapColorPercent(color[ch.id])}</Text>
                </HStack>
                <Slider value={color[ch.id]} min={MAP_COLOR_RANGE[0]} max={MAP_COLOR_RANGE[1]} step={MAP_COLOR_STEP}
                  onValueChange={(v) => setColors((all) => withMapColor(all, b.id, { [ch.id]: v }))} />
              </VStack>
            ))}
            <Button label="Reset to Default" modifiers={[disabled(isDefaultMapColor(color))]}
              onPress={() => setColors((all) => withMapColor(all, b.id, MAP_COLOR_DEFAULT))} />
          </DisclosureGroup>
        );
      })}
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
        {active && !active.signedOut && <MapColorsSection />}
      </Form>
    </Host>
  );
}
