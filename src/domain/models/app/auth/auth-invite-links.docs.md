# Invite Links

> One shared link that lets many people ask for an invitation, with one role, an expiry and a use limit.

Use when the person asks: "a link I can share so people join", "invite the whole team with one link", "a sign-up link limited to our domain".

## Operation

No operation ships for this yet: set the policy below, then create links with the API.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles: [{ name: manager, level: 60 }]
  inviteLinks:
    roles: [member, viewer] # what a link may grant
    creators: [admin, manager] # default: every administrator role
    maxLifetime: 30d # default 7d, at most 90d
```

```bash
curl -X POST https://app.example.com/api/auth/invite-links -H "Cookie: $SESSION" -H 'Content-Type: application/json' \
  -d '{ "role": "member", "expiresIn": "14d", "maxUses": 40, "allowedEmailDomains": ["atelier-marceau.example"] }'
```

The answer is `201` with the link and its address, shown once: store it then, nothing returns it later. `GET /api/auth/invite-links` lists the live links a creator made, and every live link to an administrator, never with their address. `DELETE /api/auth/invite-links/:id` revokes one (its creator or an administrator). `GET /invite/<secret>` is the link's page: the app, the role, an address field and a "Send me an invitation" button; its `POST` with `{ email }` answers `202` whatever the address.

## Constraints

- A link is asked for with `role`, `expiresIn`, `maxUses` and `allowedEmailDomains`. Any other name answers `400`, says which, and makes no link.
- Anyone who holds a live link can ask for an invitation. Share it where you would share the role.
- A link grants one role, at or below its creator's level. It works until it expires (`expiresIn`, such as `14d`, at most `maxLifetime`), is revoked, or has made `maxUses` accounts (1 to 1000). `allowedEmailDomains` narrows it, inside the app's own allowed domains.
- The link only sends an invitation to the typed address, which the person must open. Every invitation rule applies. An address that already has an account gets a reminder to sign in, and nothing changes; the answer is the same for every address.
- Uses count when accounts are made, so typing addresses cannot use a link up. The link is checked again when an invitation is accepted.
- A link stops working once its creator no longer holds a role at or above the role it grants. A non-admin creator passes on her scope grants, read when the invitation is accepted.
- Unknown, expired, revoked and used-up links all show "This invite link is no longer valid." with `404`.
- One client address may send 10 addresses through links an hour, and one address may go through one link 3 times an hour. Past that: `429`, nothing sent. A creator holds at most 50 live links.
- A link role that is an administrator role, the guest role of an anonymous strategy, or a role that does not exist stops the server at start.
- Creating, listing and revoking need a signed-in session. An API key may only list.
- With `auth.passkeys.requireForAdmin` on, an administrator's password session or API key sees only the links she made, and revokes only those. Where `creators` is not set, she makes a link only once signed in with her passkey (`404` otherwise).
- The operator console does not list links. The audit log records creation, revocation and each account made, never an address. An expired or revoked link is deleted 30 days later. A creator's links are deleted with her account.

## Prove it live

Open the returned address signed out: the page names the role; submitting an address answers `202` and that inbox receives an invitation.

## Configuration

<!-- sovrium:options AuthInviteLinksSchema -->
