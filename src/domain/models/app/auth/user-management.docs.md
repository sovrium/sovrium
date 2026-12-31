# User Management

> The admin API every user after the first passes through: create, list, change a role, reset a password, impersonate, and what the audit log keeps.

Use when the person asks: "create an account for my colleague", "make Léa an admin", "reset someone's password", "log in as a user to help them".

## Operation

No operation ships for this yet: an admin calls the API below. (The first admin is on **First Administrator**.)

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }] # the admin API exists whenever auth does
```

```bash
curl -X POST https://app.example.com/api/auth/admin/set-role -H "Cookie: $SESSION" \
  -H 'Content-Type: application/json' -d '{ "userId": "…", "role": "admin" }'
```

The endpoints, each under `/api/auth/admin/`: `create-user` (you choose the password, and **no email is sent**), `list-users` (paged, search by email or name), `get-user/:id` (role, ban status and verification flag; `404` for unknown ids), `set-role` (a built-in or a declared custom role), `set-user-password`, `list-user-sessions`, `revoke-user-session` (signs one session out), `impersonate-user` (starts and stops impersonation for support). To onboard a person, send an invitation instead of `create-user`: she chooses her own password, and no credential travels in a chat message.

## Constraints

- Each endpoint needs an admin session. Without a session it answers `401`; any other role gets `404`.
- A role change that would remove the last admin able to sign in is refused: a routine demotion cannot lock everyone out. Two demotions at once that would leave no admin: the second is undone and answers `409`.
- `create-user`: a missing or malformed address, a missing password, an existing address, an address on the reserved `.invalid` domain, or an `id` in `data` answers `400`.
- `create-user` takes `email`, `password`, `name`, `role` and `data`; `update-user` takes `userId` and `data`, the role going in `data`. A name neither knows, or one an account has no field for under `data`, answers `400` naming it.
- A role must be built-in, an operator role or declared in `roles`, spelled exactly. A list, spaces, another letter case or an empty value answers `400` naming the valid roles.
- `PATCH /api/auth/admin/users/:id` behaves like set-role: `400`, `409`, or `404` for an unknown id.
- A refused password set changes nothing and ends no session.
- `invite-user` answers `invitationSent: false` and a `link` to pass on when no email left (no SMTP, or the server refused it); a caller who is not an administrator gets no link. `notice` is the sentence to show. The link opens the account: pass it to the invitee alone.
- Invitation or create-user: an invitation when a customer should choose her own password, with or without SMTP; create-user for a service or seed account with no mailbox.

## Constraints on the audit log

- Recorded: `user.role.changed` (old and new role), `user.impersonation.started` and `.stopped`, `user.banned` (with `expiresAt`, `null` for no end, and `cause` when withdrawing an invitation made the ban), `user.unbanned` and `user.password.set`. Read them at `GET /api/admin/audit-log`.
- Each entry names the admin and the account by id. Refused requests and writes that change nothing record nothing. Re-banning records.
- The ban reason and anything derived from a password are never recorded.
- Entries outlive an erased account, carrying only an id. An erased admin's entries keep the admin's tier, without id or address.

## Prove it live

`POST /api/auth/admin/set-role` demoting the only admin answers a refusal and leaves her role; `GET /api/admin/audit-log` lists each accepted change as `user.role.changed`.
