/**
 * Settings → Appearance (under This Device): the theme, and whether the tab bar shows Duty for
 * the active account (duty-tab.ts). The web's map colors come with phase 11's map content.
 */
import { Form, Host, Section, Text, Toggle } from '@expo/ui/swift-ui';
import { useAccounts } from '@/lib/accounts-context';
import { ChoicePicker } from '@/lib/choice-list';
import { useDutyTab } from '@/lib/duty-tab';
import { THEME_CHOICES } from '@/lib/prefs';
import { useThemeChoice } from '@/lib/theme';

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
      </Form>
    </Host>
  );
}
