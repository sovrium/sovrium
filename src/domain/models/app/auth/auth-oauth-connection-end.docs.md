# When an OAuth Connection Ends

> What ends an app's or AI client's connection to an account, what stops working then, and what a password change or sign-out leaves running.

Use when the person asks: "a password leaked, is Claude still connected?", "does signing out disconnect the apps?", "I banned a user, can their apps still read?".

## Operation

No operation ships for this yet: disconnect from `/oauth/connected-apps`.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
```

## What ends every connection of an account

- A ban, lifting a ban, a password reset, an admin setting the password, a password change with `revokeOtherSessions: true`, signing out of the other devices (`POST /api/auth/revoke-other-sessions`), turning on two-step verification, deleting the account. API keys keep working.
- Lifting a ban brings nothing back. If the connections cannot be ended, the ban or unban reports an error and can be tried again.
- A plain password change keeps the connections. If a password leaked, reset it, or change it with `revokeOtherSessions: true`, then check `/oauth/connected-apps`.
- Signing out ends nothing: a client that asked for `offline_access` gets a new access token with its refresh token.

## Constraints on an ended connection

- Its refresh tokens stop working, its access tokens are refused at the MCP endpoint and the claims endpoint, and a code not yet exchanged is refused `invalid_grant`, even after the user connects the client again.
- Introspection answers `{ "active": false }`.
- A token issued for a named resource is signed, so `/api/auth/oauth2/revoke` answers `unsupported_token_type`; it stops working when its session ends. A client that asks for no resource gets an ordinary token it can revoke.
- Deleting an account leaves no token of it stored.

## Prove it live

After a password reset, `POST /api/auth/oauth2/introspect` with the client's old access token answers `{ "active": false }`, and `/oauth/connected-apps` is empty.
