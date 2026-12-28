# Upgrade from 0.51: passkeys

> Passkeys that could not sign in now do in Sovrium 0.52.0, and `requireForAdmin` asks for one at every door only administrators open.

Use when the person asks: "my passkey never worked, must I register it again?", "I get a 404 in the console since the update", "I lost my passkey and can't add another", "our admin script stopped working".

## Operation

No operation ships for this yet: the option is in the config.

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  passkeys: { requireForAdmin: true }
```

## Upgrading from 0.51: passkeys that did not sign in

- From 0.48.0 to 0.51.0, a passkey made with Touch ID, a phone or most security keys could be added but did not sign in. It does now. Nothing to register again.
- If you turned `requireForAdmin` off for that reason, sign in once with the passkey, then turn it on again.

## Upgrading from 0.51: changing passkeys with `requireForAdmin`

- Once an administrator holds a passkey, adding or removing one needs a session opened with a passkey. Otherwise the answer is `403` `PASSKEY_SESSION_REQUIRED`.
- She lost her only passkey: set `requireForAdmin: false` and restart; sign in with the password, remove the lost one, add a new one; set it back to `true` and restart.

## Upgrading from 0.51: what `requireForAdmin` covers

- Everything only administrators reach answers `404` to a password session and to every API key: accounts, roles, invitations, grants, the console and its API, scheduled automations started by hand. **What Asks for an Admin's Passkey** is the full list. Members notice nothing.
- In a password session, an administrator reads runs, activity and requests as a member does.
- An agent's call that opens an account, gives a role or bans, and any call of an agent that holds a `computer.*` tool, is approved from a passkey session only.
- A script that administered the app with an API key moves to the server (`sovrium reindex`, `sovrium client`) or to an automation (`createUser`, `assignRole`, `grantAccess`, `revokeAccess`).
- A scheduled automation a script used to start by hand: give it a manual trigger with `requiredRole`.
- `/api/health` answers its status and version to everyone, and its detail only to a passkey session. Point your monitoring at the status.
- The option does not cover what an automation does. If one opens accounts, gives roles or bans, set `requiredRole` on its trigger.

## Prove it live

Sign in with the passkey: the console opens. Sign in by password: `/api/auth/admin/list-users` answers `404`.
