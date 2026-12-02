# Authentication Overview

> One `auth` block gives an app users, sessions, roles and admin user management, and its mere presence is the switch.

Add an `auth` block and your app has users. Leave it out and every authentication route answers `404`: the app is fully public. There is no `enabled` flag.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  defaultRole: member
```

Those four lines give email-and-password sign-up and sign-in, sessions, the three built-in roles and the admin user-management endpoints. `strategies` is the only required key.

## Sign-in page

`auth.loginPage` is the path of your sign-in page. It defaults to `/login`.

```yaml
auth:
  loginPage: /account/sign-in
  strategies:
    - type: emailAndPassword
```

Sovrium sends a signed-out visitor there with the way back attached: an OAuth authorize request, the OAuth consent screen, and the sign-in link of the library header (`block/navbar-simple`). A page's own `access.redirectTo` is unaffected. The operator console keeps its own page at `/_admin/login`.

:::details When `loginPage` is refused

- The value must be a path on your app: one leading `/`, no scheme, host, `?`, `#`, backslash or whitespace. `sovrium validate` names the value it refuses.

:::

## The first admin

User management, role assignment and impersonation are on as soon as `auth` exists. Signing up never grants admin: every new account gets `defaultRole`. Create the first admin through environment variables, the CLI or a one-time bootstrap token.

## Built-in roles

These three roles exist in every app and cannot be redefined. A custom role takes its own `level` between them; higher is more privileged.

| Role     | Level | Access                                                    |
| -------- | ----- | --------------------------------------------------------- |
| `admin`  | 80    | Manages users, roles and settings; every table permission |
| `member` | 40    | Standard access, and the default for a new user           |
| `viewer` | 10    | Read-only                                                 |

## Environment variables

| Variable      | Purpose                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------- |
| `BASE_URL`    | The app's public origin, for callback URLs and email links. Defaults to `http://localhost:PORT` |
| `AUTH_SECRET` | Signs tokens and session cookies. Derived from the app's root key when unset                    |

Neither is needed to boot. Set `BASE_URL` before the app is reachable from another machine.

:::details What goes wrong with these variables

- `BASE_URL` left at the localhost default on a deployed app breaks every OAuth round trip and puts `localhost` links in verification emails. It is also the one origin the app trusts as its own.
- An unset `AUTH_SECRET` is as strong as a set one. Set it only to keep sessions alive across a root-key change.
- Setting or rotating `AUTH_SECRET` signs out every active session. Store it like a database password.
- Provider credentials and signing keys always go in environment variables, never in `auth`: the config is committed and reviewed.

:::

## A complete example

```yaml
auth:
  strategies:
    - type: emailAndPassword
      minPasswordLength: 12
      requireEmailVerification: true
    - type: oauth
      providers: [google, github]
  allowSignUp: true
  defaultRole: viewer
  roles:
    - name: editor
      description: Can edit content
      level: 30
  groups:
    - name: marketing
    - name: finance
  twoFactor:
    issuer: MyApp
    backupCodes: true
```

## Configuration

<!-- sovrium:options AuthSchema depth=1 -->
