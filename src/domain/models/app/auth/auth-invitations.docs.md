# Invitations

> Onboarding somebody without inventing her password: a single-use link, a role carried explicitly, and what accepting or declining does.

Use when the person asks: "invite my colleague by email", "send an invitation to join the app", "resend or cancel an invitation".

## Operation

No operation ships for this yet: an admin calls the API below; the wording is config.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  invitationTokenExpiry: 72h # the default
  emailTemplates:
    invitation:
      subject: 'You are invited to join, $name'
      text: |
        Hi $name,
        $inviterName invited you to join.
        Set your password: $url
```

The admin gives an address, a name and a role; Sovrium emails a single-use link, and the invitee sets her own password. Invitations work even when public sign-up is closed. The endpoints: `POST /api/auth/admin/invite-user` (an address, a name and a role, no password), `POST /api/auth/admin/accept-invitation` (backs the accept page), `POST /api/auth/decline-invitation` (the token alone; withdraws it), `GET /api/admin/invitations` (every outstanding one, expired included, with `id` and `status`), `POST /api/admin/invitations/:id/resend` (sends again and restarts the expiry), `DELETE /api/admin/invitations/:id` (revokes). Letting another role invite is on **Delegated Invitations**.

## Constraints

- The link opens the first page declaring `invitation`; without one, the console's invitation page, or the built-in `/accept-invitation`. Accepting verifies the address and runs the `auth` automations for `emailVerified`, `invitationAccepted` and `signIn`.
- The invitee lands on the console Overview if her role opens the console; any other role on `auth.landingPath`, or the app's root. An invitation page of your own sends everyone to its `onSuccess.navigate`.
- Issuing answers `401` without a session, and `404` when the caller may not invite that role, never `403`. It answers `400` for invalid input, and `422` when the address already belongs to an account that can sign in; an account still waiting on its invitation can be invited again.
- Accepting answers `400` for an invalid token and `410` for an expired one. A token works once. Declining needs no session; an unknown, used or withdrawn token answers `404`.
- With no SMTP, or when the mail server refuses the message, the invitation is made all the same. `invite-user` answers `invitationSent: false`, a resend `mailed: false`, and an administrator gets the `link` to pass on, in that answer only: no list and no activity entry holds it. A strictly local server also prints the unsent message, link included, in its own output. The console's Users page shows it.
- With no role in the invitation, the invitee gets `defaultRole`.
- The link in an invitation opens on `BASE_URL`, or, when none is set, on the address the server is listening on. Set `BASE_URL` to the public address whenever people reach the server some other way: through a proxy, on a Unix socket, or while it listens on every address.
- Nothing in the request that sent the invitation changes it, whether its host or the browser's `Origin` and `Referer`.
- An invitation nobody accepts stays listed as expired until it is resent, revoked or declined. Its link answers `410`.

## Constraints on the invited account

- Until the invitation is accepted, its account opens only through it. A sign-in link, mailed code, password reset or provider sign-in for that address is answered as for an unknown address, and nothing is mailed.
- Declining or revoking removes the account only when the invitation created it and it has no other way in. An account that existed before, or can already be signed in to, keeps everything but the invitation.
- Revoking an invitation whose account was already signed in to another way bans it and ends its sessions and API keys. An administrator can lift the ban.
- An invitation sent by an earlier version, or resent in place of one, does not record whether it created its account. Revoking it bans an account with no way in instead of removing it.
- A revoke that would leave no administrator able to sign in answers `409`.
- A ban caused this way is audited as "Banned a user", no end date, with `metadata.cause` `invitation_revoked` (done by the administrator) or `invitation_declined` (done by the invited account). A revoke that removes the account records no ban.
- With sign-up open, the address can then sign up like anyone else, with none of the invitation's role or access.

## Prove it live

After `POST /api/auth/admin/invite-user`, the inbox gets the link and `GET /api/admin/invitations` lists it.
