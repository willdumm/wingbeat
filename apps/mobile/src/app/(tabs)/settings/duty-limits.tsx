/**
 * Settings → Duty Limits (admin only), the web's Duty limits page: the operator's §135.267
 * method as dated entries (GET /api/duty-methods), newest first, each day of the duty log using
 * the one in force on it (core's dutyMethodOn). A tap edits an entry and + adds one, in the
 * method form (duty-method.tsx); touch and hold, or a swipe, removes one. A removal sends the
 * list's history id, so a change another admin made since it loaded is refused and the page
 * offers to reload, as the history does when it shows a newer change on opening.
 */
import { Stack, useRouter } from 'expo-router';
import { Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { deleteDutyMethod, getDutyMethods } from '@wingbeat/core/api/duty';
import { dutyDatedNewestFirst, dutyDatedWhen, dutyMethodOn, type DutyMethodEntry } from '@wingbeat/core/duty';
import { DUTY_METHOD_HISTORY_REF } from '@wingbeat/core/edit-history';
import { DUTY_LIMITS_ABOUT, dutyMethodName, dutyMethodRemoveQuestion } from '@wingbeat/core/settings/duty-limits';
import { useAccounts } from '@/lib/accounts-context';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow } from '@/lib/detail-row';
import { alertEditConflict, useLastEdit, withConflict } from '@/lib/edit-conflict';
import { LoadedRows } from '@/lib/loaded-rows';
import { EditDeleteRow } from '@/lib/menu-row';
import { Placeholder } from '@/lib/placeholder';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded, useReloadOnFocus } from '@/lib/use-loaded';

export default function DutyLimitsScreen() {
  const router = useRouter();
  const { client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  const admin = isAdmin(bootstrap);
  const methods = useLoaded(admin ? getDutyMethods : null);
  const tz = bootstrap?.instance?.timezone ?? '';
  const base = methods.data?.last_history_id ?? 0;
  const lastEdit = useLastEdit(tz, methods.data ? DUTY_METHOD_HISTORY_REF : null, base,
    (h) => alertEditConflict(tz, h, methods.reload));

  useReloadOnFocus(methods);

  if (!bootstrap?.instance || !client) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can change the duty limits." />;
  const openForm = (e: DutyMethodEntry | null) =>
    router.push({ pathname: '/settings/duty-method', params: { base: String(base), ...(e ? { date: e.effective_date } : {}) } });

  const remove = (entries: DutyMethodEntry[], e: DutyMethodEntry) => confirmDestructive(run, 'Remove Entry?',
    dutyMethodRemoveQuestion(entries, e), 'Remove', 'Couldn’t remove the entry', async () => {
      if (await withConflict(tz, methods.reload, () => deleteDutyMethod(client, e.effective_date, base))) await methods.reload();
    });

  const entryRow = (entries: DutyMethodEntry[]) => (e: DutyMethodEntry) => (
    <EditDeleteRow key={e.effective_date} onOpen={() => openForm(e)} onDelete={() => remove(entries, e)} deleteLabel="Remove">
      <DetailRow title={dutyDatedWhen(entries, e)} detail={dutyMethodName(e.method)} />
    </EditDeleteRow>
  );

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="plus" accessibilityLabel="Change the Method" disabled={busy || !methods.data} onPress={() => openForm(null)} />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="§135.267 Method"
            footer={<Text>{DUTY_LIMITS_ABOUT + ' Touch and hold or swipe to remove one.' + (lastEdit ? '\n\n' + lastEdit : '')}</Text>}>
            <LoadedRows loaded={methods} what="the duty method">
              {(d) => {
                const entries = dutyDatedNewestFirst(d.methods);
                return entries.length
                  ? entries.map(entryRow(entries))
                  : <DetailRow title="Every day" detail={dutyMethodName(dutyMethodOn([], '')) + ', until an entry is added'} />;
              }}
            </LoadedRows>
          </Section>
        </Form>
      </Host>
    </>
  );
}
