# Guest Sign-in

> Let a visitor start at once as a guest, keep her work when she signs up, and have unused guest accounts deleted.

Use when the person asks: "let people try it without an account", "guest mode", "keep what they did when they sign up later".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  allowSignUp: true # an upgrade is a sign-up
  strategies:
    - { type: emailAndPassword }
    - { type: anonymous, role: guest, deleteAfter: 30d }
  roles: [{ name: guest, level: 5 }]
```

A guest account has no address, the name "Guest" and the strategy's `role`. The client signs in with `POST /api/auth/sign-in/anonymous` and no body. Signing up from a guest session keeps the same account and what it made, now with `defaultRole`. Every sign-up rule applies first; the account stays a guest when one refuses.

## Constraints on the guest role

- `role` must be a role the app declares. It cannot be an administrator role, `defaultRole`, a role an access request or invite link may grant, or a role a compulsory second factor covers.
- Nothing else may grant that role. An administrator, an invitation, an invite link, an access request, SCIM, an automation and `sovrium seed` get `400`. An `auth.sso` `roleMapping` or an agent naming it stops the server at start.
- `anonymous` as the only way in (no other strategy, no `auth.sso` provider) stops the server at start, since a guest could never sign up.
- A guest sign-in sent with a session already open answers `400`.
- A guest account unused for `deleteAfter` is deleted with everything an account deletion erases. A guest who signs out or clears her browser cannot come back to it.
- At most 30 guest sign-ins an hour come from one client address. A public app open to guests should put its own challenge in front of the page.

## Constraints on what a guest can do

- She cannot sign in by phone, add a phone number, create an API key, turn on two-step verification, register a passkey, make an access request or create an invite link. She signs up first.
- She reaches no `/api/auth` endpoint other than the session read, sign-out, her own sessions, her name and image, and sign-up or sign-in. The rest answer `404`, as do all administrator routes.
- She cannot upload a picture. She can export and delete her data (`/api/account/export`, `/api/account/delete`).
- She cannot be impersonated: `POST /api/auth/admin/impersonate-user` answers `400 CANNOT_IMPERSONATE_GUEST`.
- She joins the app's organization only once she signs up.
- Her address reads as empty everywhere: `null` in answers, nothing in `$user.email` or `{{trigger.data.user.email}}`. A user search finds a guest by name only.
- Signing in to an existing account, or accepting an invitation, from a guest session moves nothing into that account.

## Prove it live

`POST /api/auth/sign-in/anonymous` with no body opens a session whose user is named "Guest" with the `guest` role.

## Configuration

<!-- sovrium:options AnonymousStrategySchema -->
