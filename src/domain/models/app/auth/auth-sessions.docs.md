# Sessions

> The server-managed session a successful sign-in issues, the endpoints that inspect and revoke it, and the active-scope cookie a multi-tenant app adds on top.

Signing in opens a session, held in an `httpOnly` cookie. With no settings, it lasts seven days and is extended while it is used.

```yaml
auth:
  sessions:
    idleTimeout: 30m # ends a session unused this long
    absoluteTimeout: 12h # ends it this long after sign-in, however used
    single: true # a new sign-in ends the account's other sessions
```

An ended session is answered as no session. A page sends the reader to sign in, saying the session ended, and the API answers as for a visitor. Signing in again works under the new rules.

:::details How the session limits apply

- `absoluteTimeout` must be longer than `idleTimeout`.
- API keys and OAuth access tokens are not sessions: they keep their own lifetimes.
- A page left open counts as used: its own requests keep the session alive. Messages on an open live connection do not.
- Use is recorded at most once a minute, so a session can outlive `idleTimeout` by up to a minute.
- "Don't remember me" only ends the cookie when the browser closes. The server timeouts still apply.
- A timed-out session's live connections close within 30 seconds. A sign-out or a newer `single` sign-in closes them at once.
- `single` applies to every way in, invitations and two-step sign-in included. It is logged as `user.sessions.replaced`. An admin acting as someone neither ends that person's sessions nor is ended by them.
- Sessions opened before you set limits follow them from their next request.

:::

## Inspecting and ending a session

| Method | Endpoint                          | Does                                                 |
| ------ | --------------------------------- | ---------------------------------------------------- |
| `GET`  | `/api/auth/get-session`           | Returns the current session and user, or a null body |
| `GET`  | `/api/auth/list-sessions`         | Lists the caller's own active sessions               |
| `POST` | `/api/auth/sign-out`              | Ends the current session; safe to call twice         |
| `POST` | `/api/auth/revoke-session`        | Ends one session by id                               |
| `POST` | `/api/auth/revoke-other-sessions` | Ends every session except the current one            |

`get-session` answers a null body, not an error, when nobody is signed in. Poll it to show who is signed in.

:::details What else ends every session of an account

- **A password reset** ends every session on every device, revokes the account's API keys, and disconnects every connected client.
- **Turning on two-step verification** ends every other session, revokes the account's API keys, and disconnects every connected client.
- **A ban** makes the account read as signed out from its next request, even a ban written directly in the database. When a dated ban ends, the same session works again.
- **Changing the signing secret** signs every user out: rotating `AUTH_SECRET`, setting it for the first time, or changing the root key it derives from.

:::

## Session security

A session works only from the browser that opened it, so a copied cookie is refused. A browser or system update keeps you signed in. Behind a proxy declared with `TRUSTED_PROXY_HOPS`, the session is also kept to its address (an IPv4 address exactly, an IPv6 address by its /64).

The cookie is `Secure` unless the app is bound to loopback. `NODE_ENV=production` changes nothing here.

:::details What decides the cookie flags

- The app reads its address from `BASE_URL`, then `SOVRIUM_BIND_HOST`. A loopback address drops `Secure` and origin checks, so `http://localhost` works in development.
- `0.0.0.0` and `::` are not loopback: the cookie stays `Secure`.
- A refused session sends the reader to sign in with the cookies expired. The message is the `auth.sessionEnded` word, renamed under `sovrium.auth.sessionEnded`.
- A second cookie, `sovrium-session-mark` (`__Host-sovrium-session-mark` when `Secure`), lets a page notice a sign-in or sign-out in another tab. It names nobody, is no credential, and is strictly necessary: it needs no consent.

:::

## Switching the active record

In a multi-tenant app, one user may hold grants on several records of a scope table, such as a finance director for three client companies. The active-scope endpoints let them pick the record in context.

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: customer-admin
  scopeTables: [clients]
  landingPath: /portal
```

| Method   | Path                                   | Does                                                         |
| -------- | -------------------------------------- | ------------------------------------------------------------ |
| `POST`   | `/api/session/active-scope/:tableSlug` | Sets the record in context; `403` if the user holds no grant |
| `GET`    | `/api/session/active-scope/:tableSlug` | Returns the record in context, or null                       |
| `DELETE` | `/api/session/active-scope/:tableSlug` | Clears it                                                    |

A page filter reads the choice as `$currentUser.activeAssignment`. Sovrium checks it against the user's grants on every read, so a stale or forged value falls back to their first record.

:::details When the active scope is refused

- A table slug not in `scopeTables` answers `404`.
- `scopeTables` must name tables of the app, with no duplicates.
- A row-level rule naming `$currentUser.activeAssignment` is refused. Scope the rule with `$currentUser.assignments.<table>` instead.

:::

## Configuration

<!-- sovrium:options AuthSessionsSchema -->

## Related reading

- **Assignments & Landing Guards**: grants and the `$currentUser.assignments` token.
- **API Keys**: credentials with their own lifetime.
