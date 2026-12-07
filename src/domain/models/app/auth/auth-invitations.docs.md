# Invitations

> Onboarding somebody without inventing their password: a single-use link, a role carried explicitly, and a delegated grant with three limits.

An invitation onboards someone without an admin choosing their password. The admin gives an address, a name and a role; Sovrium emails a single-use link, and the invitee sets their own password.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  invitationTokenExpiry: '72h' # the default
  emailTemplates:
    invitation:
      subject: 'You are invited to join, $name'
      text: |
        Hi $name,
        $inviterName invited you to join.
        Set your password: $url
        This invitation expires in 72 hours.
```

Invitations work even when public sign-up is closed.

## The endpoints

| Endpoint                                 | Behaviour                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| `POST /api/auth/admin/invite-user`       | Takes an address, a name and a role, and no password                                       |
| `POST /api/auth/admin/accept-invitation` | Backs the accept page; the invitee sets a password and is signed in                        |
| `POST /api/auth/decline-invitation`      | Backs the decline form; takes the token alone and withdraws the invitation                 |
| `GET /api/admin/invitations`             | Lists every outstanding invitation, expired ones included, each with its `id` and `status` |
| `POST /api/admin/invitations/:id/resend` | Sends the invitation again and restarts its expiry; the `id` comes from the list           |
| `DELETE /api/admin/invitations/:id`      | Revokes the invitation; the `id` comes from the list                                       |

The link opens the first page declaring `invitation`. Without one, it opens the console's invitation page, or the built-in `/accept-invitation`. Accepting verifies the address and runs the `auth` automations for `emailVerified`, `invitationAccepted` and `signIn`.

The invitee lands on the console Overview if their role opens the console. Any other role lands on `auth.landingPath`, or the app's root. An invitation page of your own sends everyone to its `onSuccess.navigate`.

:::details When issuing, accepting or declining is refused

- Issuing answers `401` without a session, and `404` when the caller may not invite that role. It never answers `403`.
- Issuing answers `400` for invalid input, and `422` when the address already belongs to an account that can sign in. An account still waiting on its invitation can be invited again.
- Accepting answers `400` for an invalid token and `410` for an expired one. A token works once.
- Declining needs no session. An unknown, used or withdrawn token answers `404`.
- With no role in the invitation, the invitee gets `defaultRole`.
- The link uses `BASE_URL`, or the address the request reached (a forwarded one only behind `TRUSTED_PROXY_HOPS`). The inviting browser's `Origin` or `Referer` is never used, so an invitation cannot point to another domain.
- An invitation nobody accepts stays listed as expired until it is resent, revoked or declined. Its link answers `410`.

:::

:::details What an invitation does to its account

- Until the invitation is accepted, its account opens only through it. A sign-in link, mailed code, password reset or provider sign-in for that address is answered as for an unknown address, and nothing is mailed.
- Declining or revoking removes the account only when the invitation created it and it has no other way in. An account that existed before, or can already be signed in to, keeps everything but the invitation.
- Revoking an invitation whose account was already signed in to another way bans it and ends its sessions and API keys. An administrator can lift the ban.
- An invitation sent by an earlier version, or resent in place of one, does not record whether it created its account. Revoking it bans an account with no way in instead of removing it.
- A revoke that would leave no administrator able to sign in answers `409`.
- When revoking or declining an invitation bans its account, the audit log records the ban as "Banned a user", with no end date. Its `metadata.cause` says whether a revoke (`invitation_revoked`, done by the administrator) or a decline (`invitation_declined`, done by the invited account) caused it. A revoke that removes the account records no ban.
- With sign-up open, the address can then sign up like anyone else, with none of the invitation's role or access.

:::

## Letting a role invite

By default only admins invite. `canInvite: true` lets another role invite too.

```yaml
auth:
  roles:
    - name: engineer
      level: 80
    - name: customer-admin
      level: 40
      canInvite: true
    - name: customer-member
      level: 20
  scopeTables:
    - clients
```

An invitee of a delegated inviter receives the inviter's own grants, under the invited role: one grant per scope table, naming every record the inviter reaches. An admin's invitee receives no grants; assign them separately.

:::details What a delegated inviter cannot do

- Invite a role above their own level. The answer is `404`.
- Invite a role that opens the operator console, whatever the levels.
- List, resend or revoke invitations. Those stay with admins and answer `404`, since they range over every invitation in the app.

:::

## Invitation or create-user

| You want                                       | Reach for                                                 |
| ---------------------------------------------- | --------------------------------------------------------- |
| A customer to choose their own password        | An invitation: they never see an admin-set secret         |
| A service or seed account, no mailbox involved | Create-user: you set the password and nothing is sent     |
| To onboard while SMTP is not configured        | Create-user: an invitation email would never be delivered |

## Related reading

- **Access Requests & Invite Links**: letting people ask for access, or join through a shared link.
- **User Management**: `create-user` and the admin API.
- **Auth & Form Triggers**: automations that run on `invitationAccepted`.
