/**
 * Settings → Users (admin only), the web's Users page: the users (core's userDetail) and the
 * invites not yet used (inviteDetail), each list loaded on its own as the web's, and again when
 * the page is shown, after a user's page or the invite form. A tap opens a user's page
 * (user.tsx), or an invite's link (link.tsx); touch and hold, or a swipe, deletes a user or
 * revokes an invite. + opens the invite form (invite.tsx).
 */
import { Fragment, useEffect, useRef } from 'react';
import { Stack, useIsFocused, useRouter } from 'expo-router';
import { Button, ContextMenu, Form, Host, Section, SwipeActions, Text } from '@expo/ui/swift-ui';
import { disabled } from '@expo/ui/swift-ui/modifiers';
import { deleteInvite, deleteUser, getInvites, getUsers, type Invite, type User } from '@wingbeat/core/api/users';
import { inviteDetail, inviteLinkTitle, invitePath, userDeletable, userDeleteQuestion, userDetail, userEditable } from '@wingbeat/core/settings';
import { useAccounts } from '@/lib/accounts-context';
import { origin } from '@/lib/api';
import { useBootstrap } from '@/lib/bootstrap-context';
import { DetailRow, RowTag } from '@/lib/detail-row';
import { LoadedRows } from '@/lib/loaded-rows';
import { Placeholder } from '@/lib/placeholder';
import { confirmDestructive, useBusy } from '@/lib/use-busy';
import { useLoaded } from '@/lib/use-loaded';

export default function UsersScreen() {
  const router = useRouter();
  const { active, client } = useAccounts();
  const { bootstrap } = useBootstrap();
  const [busy, run] = useBusy();
  // A viewer, here by a stale link, is shown why there's nothing, without asking for it.
  const admin = bootstrap?.me.role === 'admin';
  const users = useLoaded(admin ? getUsers : null);
  const invites = useLoaded(admin ? getInvites : null);

  // useLoaded loads them when the page opens (and for another account); this is for coming
  // back to it.
  const focused = useIsFocused();
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && !wasFocused.current) { users.reload(); invites.reload(); }
    wasFocused.current = focused;
  }, [focused]);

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
    const content = <Button onPress={() => openUser(u)}>{detail}</Button>;
    const removeButton = userDeletable(u, bootstrap.me.id) &&
      <Button role="destructive" label="Remove" systemImage="person.badge.minus" onPress={() => removeUser(u)} />;
    return (
      <SwipeActions key={u.id}>
        <ContextMenu>
          <ContextMenu.Items>
            <Button label="Edit" systemImage="pencil" onPress={() => openUser(u)} />
            {removeButton}
          </ContextMenu.Items>
          <ContextMenu.Trigger>{content}</ContextMenu.Trigger>
        </ContextMenu>
        {removeButton && <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>{removeButton}</SwipeActions.Actions>}
      </SwipeActions>
    );
  };

  const inviteRow = (i: Invite) => {
    const revokeButton = <Button role="destructive" label="Revoke" systemImage="xmark.circle" onPress={() => revoke(i)} />;
    return (
      <SwipeActions key={i.id}>
        <ContextMenu>
          <ContextMenu.Items>
            <Button label="Show Invite Link" systemImage="qrcode" onPress={() => openInvite(i)} />
            {revokeButton}
          </ContextMenu.Items>
          <ContextMenu.Trigger>
            <Button onPress={() => openInvite(i)}>
              <DetailRow title={i.invited_name} detail={inviteDetail(tz, i)} trailing={<RowTag text="Invited" />} />
            </Button>
          </ContextMenu.Trigger>
        </ContextMenu>
        <SwipeActions.Actions edge="trailing">{revokeButton}</SwipeActions.Actions>
      </SwipeActions>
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
