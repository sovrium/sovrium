# Authentication Overview

> One `auth` block gives an app users, sessions, roles and admin user management; its presence is the switch.

Use when the person asks: "people must log in", "add a login page", "only my team can open the app", "who is the first admin?".

## Operation

No operation only turns sign-in on. `set_access` with `who: signed-in` or `roles`, and `add_page` with `who: signed-in` (its default), turn it on when the app has none:

```bash
sovrium op add_page --json '{"pattern": "list", "entity": "Invoices", "who": "signed-in"}'
```

They write `auth: { strategies: [{ type: emailAndPassword }] }` alone: email and password, sign-up closed, nothing opened to visitors. Every other `auth` key: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }] # the only required key
  loginPage: /account/sign-in # default /login
  defaultRole: member
```

## Constraints

- Without an `auth` block every authentication route answers `404`. Every reader is a visitor, who holds what tables, views and fields open to `all`. There is no `enabled` flag.
- Sign-up stays closed until `allowSignUp: true`.
- `loginPage` must be a path on the app: one leading `/`, no scheme, host, `?`, `#`, backslash or whitespace. `sovrium validate` names the value it refuses.
- A signed-out visitor is sent to `loginPage` with the way back attached from an OAuth authorize request, the OAuth consent screen and the sign-in link of the library header (`block/navbar-simple`). A page's own `access.redirectTo` is unaffected. The operator console keeps its own page at `/_admin/login`.
- User management, role assignment and impersonation are on as soon as `auth` exists. Signing up never grants admin.
- The first admin: `sovrium dev` prints one; a started app prints a one-time token in its banner (one hour, also in container logs); or `sovrium admin create`, or `AUTH_ADMIN_EMAIL` with `AUTH_ADMIN_PASSWORD`.
- Three built-in roles exist in every app and cannot be redefined: `admin` (level 80: users, roles, settings, every table permission), `member` (40, the default for a new user), `viewer` (10, read-only). A custom role takes a `level` between them; higher is more privileged.

## Constraints on `BASE_URL` and `AUTH_SECRET`

- `BASE_URL` is the app's public origin, for callback URLs and email links; default `http://localhost:PORT`. Neither variable is needed to boot; set `BASE_URL` before the app is reachable from another machine.
- `BASE_URL` left at the localhost default on a deployed app breaks every OAuth round trip and puts `localhost` links in verification emails. It is also the one origin the app trusts as its own.
- `AUTH_SECRET` signs tokens and session cookies; unset, it is derived from the app's root key and is as strong. Set it only to keep sessions alive across a root-key change.
- Setting or rotating `AUTH_SECRET` signs out every active session. Store it like a database password.
- Provider credentials and signing keys always go in environment variables, never in `auth`: the config is committed and reviewed.

## Prove it live

`sovrium dev` prints the first admin's address and password. Signed out, `GET /api/auth/get-session` answers `null`.

## Configuration

<!-- sovrium:options AuthSchema depth=1 -->
