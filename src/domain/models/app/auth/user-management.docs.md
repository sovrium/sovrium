# User Management

> Where the first administrator comes from on a fresh database, and the admin API every later user passes through.

On a fresh database, create the first admin from environment variables. Later users go through the admin API, which exists whenever the app has an auth block.

```bash
AUTH_ADMIN_EMAIL=admin@example.com
AUTH_ADMIN_PASSWORD=<choose a long password>
AUTH_ADMIN_NAME=System Administrator # optional, default "Administrator"
```

The first boot creates the admin with a verified address. Later boots change nothing, so the variables can stay set.

:::details When the environment variables create nothing

- With no auth block, or once any user exists, nothing is created. If no account holds the address, startup warns; run `sovrium admin create <email>` instead.
- `AUTH_ADMIN_EMAIL` without a password, and without the Sovrium Cloud variables below, creates nothing and logs a warning.
- An existing account with that address is never modified, whatever its role.
- The password must meet the minimum length. It is never logged.

:::

## Other ways to create the first admin

Run `sovrium admin create` on the server. It prompts for the password.

```bash
sovrium admin create admin@example.com --name "Ada Lovelace"
```

Or boot with no admin email and an empty database: the startup banner prints a one-time token once. Claim it within the hour:

```bash
curl -X POST http://localhost:3000/api/admin/bootstrap/claim \
  -H 'Content-Type: application/json' \
  -d '{ "token": "<64-hex-token>", "email": "admin@example.com", "password": "<choose a long password>", "name": "Admin" }'
```

:::details When the bootstrap claim is refused

- An invalid, expired or already used token answers `401`, and the rest of the body is not read.
- An address nobody can receive mail at, or a password on the breach list, answers `400` saying why. The token stays valid for a corrected claim.
- Once any admin exists, the route answers `404`. A leaked token cannot reopen it.
- Only the token's hash is stored, and it is printed once, never logged.

:::

## Signing in with Sovrium Cloud

An app hosted on Sovrium Cloud receives these variables. With them, its console sign-in page offers **Sign in with Sovrium Cloud**.

| Variable                             | Value                                                    |
| ------------------------------------ | -------------------------------------------------------- |
| `SOVRIUM_PLATFORM_SSO_ISSUER`        | The Cloud's issuer, an absolute `https` URL              |
| `SOVRIUM_PLATFORM_SSO_CLIENT_ID`     | The app's client id at the Cloud                         |
| `SOVRIUM_PLATFORM_SSO_CLIENT_SECRET` | The app's client secret                                  |
| `SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT` | Optional: the owner's Cloud user id, for the first admin |

With `AUTH_ADMIN_EMAIL`, no password and an admin subject, an empty app creates its admin with no password, bound to that Cloud user.

:::details How Cloud sign-in matches accounts

- The first three variables go together. Setting only some refuses to boot, naming the missing ones.
- A password pair, when set, wins over the admin subject.
- A Cloud user signs in only to the account bound to their Cloud user id. Signing in never creates an account, and a matching email binds nothing.
- An admin with a password connects a Cloud account from their profile page. The Cloud must report the email as verified.
- A Cloud user bound elsewhere cannot be connected. An account binds one Cloud user. Disconnecting is refused when it is the account's only way in.
- When the Cloud's ID token carries no address, the app reads it from the Cloud's user-info answer, only when that answer names the same Cloud user as the verified token.
- The app keeps none of the Cloud's tokens after sign-in, and starts while the Cloud is unreachable.

:::

## The admin API

Each endpoint needs an admin session. Without a session it answers `401`; any other role gets `404`.

| Operation      | Endpoint                                   | Notes                                                         |
| -------------- | ------------------------------------------ | ------------------------------------------------------------- |
| Create user    | `POST /api/auth/admin/create-user`         | You choose the password, and **no email is sent**             |
| List users     | `GET /api/auth/admin/list-users`           | Paged, with search by email or name                           |
| Get user       | `GET /api/auth/admin/get-user/:id`         | Role, ban status and verification flag; `404` for unknown ids |
| Set role       | `POST /api/auth/admin/set-role`            | A built-in or a declared custom role                          |
| Set password   | `POST /api/auth/admin/set-user-password`   | Resets a password                                             |
| List sessions  | `GET /api/auth/admin/list-user-sessions`   | A user's active sessions                                      |
| Revoke session | `POST /api/auth/admin/revoke-user-session` | Signs one session out                                         |
| Impersonate    | `POST /api/auth/admin/impersonate-user`    | Starts and stops impersonation for support                    |

To onboard a person, send an invitation instead of `create-user`. They choose their own password, and no credential travels in a chat message.

**A role change that would remove the last admin able to sign in is refused.** It keeps a routine demotion from locking everyone out.

:::details What the admin API refuses

- `create-user`: a missing or malformed address, a missing password, an existing address, an address on the reserved `.invalid` domain, or an `id` in `data` answers `400`.
- A role must be built-in, an operator role or declared in `roles`, spelled exactly. A list, spaces, another letter case or an empty value answers `400` naming the valid roles.
- Two demotions at once that would leave no admin: the second is undone and answers `409`.
- `PATCH /api/auth/admin/users/:id` behaves like set-role: `400`, `409`, or `404` for an unknown id.
- A refused password set changes nothing and ends no session.

:::

:::details What the audit log records

- `user.role.changed` (old and new role), `user.impersonation.started` and `.stopped`, `user.banned` (with `expiresAt`, `null` for no end, and `cause` when withdrawing an invitation made the ban), `user.unbanned` and `user.password.set`. Read them at `GET /api/admin/audit-log`.
- Each entry names the admin and the account by id. Refused requests and writes that change nothing record nothing. Re-banning records.
- The ban reason and anything derived from a password are never recorded.
- Entries outlive an erased account, carrying only an id. An erased admin's entries keep the admin's tier, without id or address.

:::

## Related reading

- **Invitations**: onboarding people who set their own password.
- **Roles & RBAC**: the roles an admin assigns.
