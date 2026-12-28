# Passkeys for Administrators

> Ask every administrator for a passkey before she administers the app, in the console, over the API and on the app's own pages.

Use when the person asks: "admins must use a passkey", "a stolen admin password must not be enough", "why does my admin get a 404 since we turned passkeys on".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  passkeys: { requireForAdmin: true }
pages:
  - name: account
    path: /account
    components:
      - { type: form, action: { type: auth, method: registerPasskey } }
      - { type: form, action: { type: auth, method: login, strategy: passkey } }
```

An administrator signs in with her password once, registers her first passkey, then signs in again with it. Each adds hers right after the option is turned on: until then her password alone protects her account. Members are unaffected.

## Constraints

- What answers `404` without the passkey, and what is narrowed: **What Asks for an Admin's Passkey**. In an app serving customer organisations: **Admin Passkeys with Customer Organizations**.
- Once she holds a passkey, adding or removing one needs a session opened with a passkey. Otherwise `403` `PASSKEY_SESSION_REQUIRED`.
- Lost her only passkey: set `requireForAdmin: false` and restart; signed in with her password, she removes it and adds a new one; set it back to `true` and restart.
- The links emailed to decide an access request or an automation approval work as before: each carries its own proof.
- On a page, a password session gets no member or invitation list, no Access or Permissions tab on a record, no button acting on another account, nothing gated on a `capability`; what shows by `roles` stays.
- The app's own tables, actions and automations follow her role, by password and by API key.
- The option does not cover what an automation does, whoever starts it. If one opens accounts, gives roles or bans, restrict who may start it: set `requiredRole` on its trigger.
- The desktop app's own session counts as a passkey session.
- Over MCP, the admin-only tools answer only an OAuth token authorised from a passkey session, while that session lives. Sign in with the passkey, then authorise the AI client.
- Every API key gets `404` where only administrators go, one made before the option was turned on included. Move the scripts that use one first. On the server: `sovrium reindex`, `sovrium client`; in an automation: `createUser`, `assignRole`, `grantAccess`, `revokeAccess`. To start a scheduled automation from a script, give it a manual trigger with `requiredRole` too.

## Prove it live

Signed in by password, an admin gets `404` from `/api/auth/admin/list-users`; signed in with the passkey, she gets the list.
