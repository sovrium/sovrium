# Strategies Overview

> The auth.strategies array: the sign-in types, how to pick between them, guest sign-in, and the rules validation enforces.

`strategies` lists how users sign in. Every declared strategy is offered, and one user may hold several. All of them land in the same accounts, roles and sessions.

```yaml
auth:
  strategies:
    - type: emailAndPassword
    - type: oauth
      providers: [google, github]
```

| `type`             | Sign-in feels like                                  |
| ------------------ | --------------------------------------------------- |
| `emailAndPassword` | A password form                                     |
| `magicLink`        | A one-time link in the inbox                        |
| `oauth`            | A "continue with…" button                           |
| `anonymous`        | Starting at once as a guest                         |
| `phone`            | A code texted to a phone number                     |
| `wallet`           | Signing a message with an Ethereum or Solana wallet |

The last two are on **Phone & Wallet Sign-in**.

## Choosing

Pick by what your users already have.

| Situation                                               | Declare                                       |
| ------------------------------------------------------- | --------------------------------------------- |
| An internal tool whose staff already have work accounts | `oauth` alone: no password to leak or reset   |
| A customer portal with occasional logins                | `magicLink` alone: nothing to forget          |
| You need two-factor authentication                      | `emailAndPassword`: TOTP enrols on a password |
| A mixed audience, some federated and some not           | `emailAndPassword` and `oauth`                |

:::details When `strategies` is refused or a sign-in never arrives

- An empty array is refused. Omit `auth` entirely for an app with no sign-in.
- Two entries with the same `type` are refused. Declare each strategy once.
- `twoFactor` without an `emailAndPassword` strategy is refused.
- Magic links and codes need SMTP. Without it the app boots, logs a warning, and the mail never leaves.

:::

## Guest sign-in

The `anonymous` strategy lets a visitor start at once as a guest and keep her work when she signs up. A guest account has no address, the name "Guest" and the strategy's `role`.

```yaml
auth:
  allowSignUp: true # an upgrade is a sign-up
  strategies:
    - type: emailAndPassword
    - type: anonymous
      role: guest
      deleteAfter: 30d
  roles:
    - name: guest
      level: 5
```

The client signs in with `POST /api/auth/sign-in/anonymous` and no body. Signing up from a guest session keeps the same account and what it made, now with `defaultRole`. Every sign-up rule applies first; the account stays a guest when one refuses.

A guest account unused for `deleteAfter` is deleted with everything an account deletion erases. A guest who signs out or clears her browser cannot come back to it.

:::details When the guest role or guest strategy is refused

- `role` must be a role the app declares. It cannot be an administrator role, `defaultRole`, a role an access request or invite link may grant, or a role a compulsory second factor covers.
- Nothing else may grant that role. An administrator, an invitation, an invite link, an access request, SCIM, an automation and `sovrium seed` get `400`. An `auth.sso` `roleMapping` or an agent naming it stops the server at start.
- `anonymous` as the only way in (no other strategy, no `auth.sso` provider) stops the server at start, since a guest could never sign up.
- A guest sign-in sent with a session already open answers `400`.

:::

:::details What a guest cannot do

- Sign in by phone, add a phone number, create an API key, turn on two-step verification, register a passkey, make an access request or create an invite link. She signs up first.
- Reach any `/api/auth` endpoint other than the session read, sign-out, her own sessions, her name and image, and sign-up or sign-in. The rest answer `404`, as do all administrator routes.
- Upload a picture. She can export and delete her data (`/api/account/export`, `/api/account/delete`).
- Be impersonated: `POST /api/auth/admin/impersonate-user` answers `400 CANNOT_IMPERSONATE_GUEST`.
- Join the app's organization before she signs up.
- A guest account's address reads as empty everywhere: `null` in answers, nothing in `$user.email` or `{{trigger.data.user.email}}`. A user search finds it by name only.
- Signing in to an existing account, or accepting an invitation, from a guest session moves nothing into that account.
- At most 30 guest sign-ins an hour come from one client address. A public app open to guests should put its own challenge in front of the page.

:::

## Configuration

<!-- sovrium:options AuthStrategySchema -->

<!-- sovrium:options AnonymousStrategySchema -->
