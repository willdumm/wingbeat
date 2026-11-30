/**
 * Settings → Get Started (admin only), the web's first-run setup checklist: core's steps in the
 * order that matters, each tagged Done, To Do or Optional, all of them shown here (Settings
 * lists the page only while a required one is left and it isn't hidden). A tap opens the page
 * that does the step's work, its add form when there's nothing there yet; regions and named
 * points have no page in the app yet. Hide Checklist saves core's setupDismissRequest; the
 * General page's Show Setup Checklist brings it back.
 */
import { useRouter, type Href } from 'expo-router';
import { Button, Form, Host, HStack, Image, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { patchSettings } from '@wingbeat/core/api/settings';
import { SETUP_GUIDE_ABOUT, setupDismissRequest, type SetupStep, type SetupStepState } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { Placeholder } from '@/lib/placeholder';
import { useTokens } from '@/lib/theme';
import { useBusy } from '@/lib/use-busy';
import { useSetupSteps } from '@/lib/use-setup-steps';

const STATE_TAGS: Record<SetupStepState, string> = { done: 'Done', todo: 'To Do', optional: 'Optional' };

/** The app's page for a step, or its add form; null for one the app has no page for. */
function stepRoute(step: SetupStep): Href | null {
  switch (step.page) {
    case 'general': return '/settings/general';
    case 'aircraft': return step.add ? '/settings/aircraft-info' : '/settings/aircraft';
    case 'pilots': return step.add ? '/settings/pilot' : '/settings/pilots';
    case 'trackers': return step.add ? '/settings/tracker' : '/settings/trackers';
    case 'users': return step.add ? '/settings/invite' : '/settings/users';
    case 'notifications': return '/settings/notifications';
    case 'map-content': return null;
  }
}

export default function GetStartedScreen() {
  const t = useTokens();
  const router = useRouter();
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const steps = useSetupSteps(true);
  if (bootstrap && bootstrap.me.role !== 'admin') return <Placeholder text="Only an admin can set up the instance." />;
  if (!steps || !client) return <Placeholder />;

  const hide = () => run('Couldn’t hide the checklist', async () => {
    await patchSettings(client, setupDismissRequest(true));
    router.back();
  });

  const stepRow = (step: SetupStep, i: number) => {
    const route = stepRoute(step);
    const row = (
      <DetailRow key={step.title} title={`${i + 1}. ${step.title}`} detail={step.desc + (route ? '' : ' On the web for now.')}
        trailing={(
          <HStack spacing={8}>
            <RowTag text={STATE_TAGS[step.state]} />
            {route && <Image systemName="chevron.right" size={13} color={t['text-faint']} />}
          </HStack>
        )} />
    );
    return route ? <Button key={step.title} onPress={() => router.push(route)}>{row}</Button> : row;
  };

  return (
    <Host style={{ flex: 1 }}>
      <Form modifiers={[disabled(busy)]}>
        <Section footer={<Text>{SETUP_GUIDE_ABOUT}</Text>}>
          {steps.map(stepRow)}
        </Section>
        <Section footer={<Text>Settings stops listing it; General’s Show Setup Checklist brings it back.</Text>}>
          <Button label="Hide Checklist" onPress={hide} />
        </Section>
      </Form>
    </Host>
  );
}
