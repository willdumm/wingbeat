/**
 * Settings → Users (admin only), the web's Users page: the users (core's userDetail) and the
 * invites not yet used (inviteDetail), each list loaded on its own as the web's, and again when
 * the page is shown, after a user's page or the invite form. A tap opens a user's page
 * (user.tsx), or an invite's link (link.tsx); touch and hold, or a swipe, deletes a user or
 * revokes an invite. + opens the invite form (invite.tsx).
 */
import { Fragment } from 'react';
import { Stack, useRouter } from 'expo-router';
import { Button, Form, Host, Section, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { deleteInvite, deleteUser, getInvites, getUsers, type Invite, type User } from '@wingbeat/core/api/users';
import { inviteDetail, inviteLinkTitle, invitePath, userDeletable, userDeleteQuestion, userDetail, userEditable } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { origin } from '@/lib/api';
import { isAdmin, useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { LoadedRows } from '@/lib/loaded-rows';
import { DeleteItem, EditItem, MenuRow } from '@/lib/menu-row';
import { Placeholder } from '@/lib/placeholder';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded, useReloadOnFocus } from '@/lib/use-loaded';

export default function UsersScreen() {
  const router = useRouter();
  const { active, client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  // A viewer, here by a stale link, is shown why there's nothing, without asking for it.
  const admin = isAdmin(bootstrap);
  const users = useLoaded(admin ? getUsers : null);
  const invites = useLoaded(admin ? getInvites : null);

  useReloadOnFocus(users, invites);

  if (!bootstrap?.instance || !client || !active) return <Placeholder />;
  if (!admin) return <Placeholder text="Only an admin can manage users." />;
  const tz = bootstrap.instance.timezone;
  const openUser = (u: User) => router.push({ pathname: '/settings/user', params: { id: String(u.id) } });
  const openInvite = (i: Invite) => router.push({
    pathname: '/settings/link',
    params: { url: origin(active.host) + invitePath(i), title: inviteLinkTitle({ name: i.invited_name }, false) },
  });

  const removeUser = (u: User) => confirmDestructive(run, 'Remove User?', userDeleteQuestion(u), 'Remove', 'Couldn’t remove the user',
    async () => {
      await deleteUser(client, u.id);
      await users.reload();
    });
  // As the web's, without asking: an invite is made again in a moment.
  const revoke = (i: Invite) => run('Couldn’t revoke the invite', async () => {
    await deleteInvite(client, i.id);
    await invites.reload();
  });

  const userRow = (u: User) => {
    const detail = (
      <DetailRow title={u.name} detail={userDetail(u, bootstrap.pilots)}
        trailing={u.id === bootstrap.me.id ? <RowTag text="You" /> : undefined} />
    );
    // The shared account isn't stored as a user, so there's nothing to change.
    if (!userEditable(u)) return <Fragment key={u.id}>{detail}</Fragment>;
    const removeButton = userDeletable(u, bootstrap.me.id) &&
      <DeleteItem label="Remove" systemImage="person.badge.minus" onPress={() => removeUser(u)} />;
    return (
      <MenuRow key={u.id} onOpen={() => openUser(u)} menu={<><EditItem onPress={() => openUser(u)} />{removeButton}</>}
        trailing={removeButton}>
        {detail}
      </MenuRow>
    );
  };

  const inviteRow = (i: Invite) => {
    const revokeButton = <DeleteItem label="Revoke" systemImage="xmark.circle" onPress={() => revoke(i)} />;
    return (
      <MenuRow key={i.id} onOpen={() => openInvite(i)} fullSwipe
        menu={<><Button label="Show Invite Link" systemImage="qrcode" onPress={() => openInvite(i)} />{revokeButton}</>}
        trailing={revokeButton}>
        <DetailRow title={i.invited_name} detail={inviteDetail(tz, i)} trailing={<RowTag text="Invited" />} />
      </MenuRow>
    );
  };

  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="plus" accessibilityLabel="Invite Someone" onPress={() => router.push('/settings/invite')} />
      </Stack.Toolbar>
      <Host style={{ flex: 1 }}>
        <Form modifiers={[disabled(busy)]}>
          <Section title="Users" footer={<Text>Tap a user to designate their pilot or edit their email addresses. Touch and hold or swipe to remove one.</Text>}>
            <LoadedRows loaded={users} what="the users">{(d) => d.users.map(userRow)}</LoadedRows>
          </Section>
          {/* Hidden once loaded with none, as there's nothing to show. */}
          {!(invites.data && invites.data.invites.length === 0) && (
            <Section title="Invites" footer={<Text>Tap an invite for its link and QR code. Touch and hold or swipe to revoke it.</Text>}>
              <LoadedRows loaded={invites} what="the invites">{(d) => d.invites.map(inviteRow)}</LoadedRows>
            </Section>
          )}
        </Form>
      </Host>
    </>
  );
}
