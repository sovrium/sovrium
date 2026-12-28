# Sessions

> The server-managed session a sign-in issues: how long it lasts, one session per account, and the endpoints that inspect and end it.

Use when the person asks: "log people out after 30 minutes of inactivity", "only one session per user", "sign me out of my other devices", "how long does a login last?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  sessions:
    idleTimeout: 30m # ends a session unused this long
    absoluteTimeout: 12h # ends it this long after sign-in, however used
    single: true # a new sign-in ends the account's other sessions
```

Signing in opens a session, held in an `httpOnly` cookie. With no settings, it lasts seven days and is extended while it is used. An ended session is answered as no session: a page sends the reader to sign in, saying the session ended, and the API answers as for a visitor. Cookie security is on **Session Security**; the record in context on **Active Scope**.

The endpoints: `GET /api/auth/get-session` (the current session and user, or a null body, not an error, when nobody is signed in: poll it), `GET /api/auth/list-sessions` (the caller's own active sessions), `POST /api/auth/sign-out` (safe to call twice), `POST /api/auth/revoke-session` (one session by id), `POST /api/auth/revoke-other-sessions` (all but the current one).

## Constraints

- `absoluteTimeout` must be longer than `idleTimeout`.
- API keys and OAuth access tokens are not sessions: they keep their own lifetimes.
- A page left open counts as used: its own requests keep the session alive. Messages on an open live connection do not.
- Use is recorded at most once a minute, so a session can outlive `idleTimeout` by up to a minute.
- "Don't remember me" only ends the cookie when the browser closes. The server timeouts still apply. Over HTTP it is `rememberMe: false`; a password sign-in or sign-up holding a name it does not know answers `400` naming it.
- A timed-out session's live connections close within 30 seconds. A sign-out or a newer `single` sign-in closes them at once.
- `single` applies to every way in, invitations and two-step sign-in included. It is logged as `user.sessions.replaced`. An admin acting as someone neither ends that person's sessions nor is ended by them. The desktop app's own session is never ended by, nor ends, a browser sign-in; a second browser sign-in still ends the first.
- Sessions opened before you set limits follow them from their next request.

## Constraints on what ends every session

- `revoke-other-sessions` also disconnects every connected client, such as an AI client over OAuth. The account's API keys keep working: revoke one from its own list.
- A password change (`POST /api/auth/change-password`) ends the other sessions with `revokeOtherSessions: true`. Another name answers `400` and the password stays.
- A password reset ends every session on every device, revokes the account's API keys, and disconnects every connected client.
- Turning on two-step verification ends every other session, revokes the account's API keys, and disconnects every connected client.
- A ban makes the account read as signed out from its next request, even a ban written directly in the database. When a dated ban ends, the same session works again.
- Changing the signing secret signs every user out: rotating `AUTH_SECRET`, setting it for the first time, or changing the root key it derives from.

## Prove it live

With `single: true`, sign in from a second browser: the first one's next `GET /api/auth/get-session` answers a null body.

## Configuration

<!-- sovrium:options AuthSessionsSchema -->
