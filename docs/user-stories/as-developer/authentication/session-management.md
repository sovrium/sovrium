# Session Management

> **Feature Area**: Authentication
> **Schema**: `src/domain/models/app/auth/`
> **API Routes**: `GET /api/auth/get-session`, `POST /api/auth/sign-out`, `GET /api/auth/list-sessions`, `POST /api/auth/revoke-session`, `POST /api/auth/revoke-other-sessions`, `PATCH /api/auth/admin/users/{id}`

---

## US-AUTH-SESSION-MANAGEMENT-SESSION-INSPECTION-AND-SIGN-OUT: Session Inspection & Sign-Out

**As a** developer,
**I want to** allow users to inspect their current session, list all their active sessions, and securely sign out,
**so that** my application can display authentication state, surface active devices, and end sessions on demand.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
# Note: without `auth.sessions`, a session lasts seven days and is extended
# while it is used. The limits an app may set are the Session Limits story's.
```

### Acceptance Criteria

| Spec ID                                                                | Criterion                                                                                                                                                                                                                                     | Status |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-GET-SESSION-001                                               | Returns 200 OK with session and user data for authenticated request                                                                                                                                                                           | ✅     |
| API-AUTH-GET-SESSION-002                                               | Returns null session body without authentication                                                                                                                                                                                              | ✅     |
| API-AUTH-GET-SESSION-003                                               | Returns null session body with invalid token                                                                                                                                                                                                  | ✅     |
| API-AUTH-GET-SESSION-004                                               | Returns null session body after sign-out                                                                                                                                                                                                      | ✅     |
| API-AUTH-GET-SESSION-005                                               | Session response includes metadata (id, userId, expiresAt)                                                                                                                                                                                    | ✅     |
| API-AUTH-SIGN-OUT-001                                                  | Returns 200 OK on sign-out and invalidates the session token                                                                                                                                                                                  | ✅     |
| API-AUTH-SIGN-OUT-002                                                  | Returns 200 OK even when called without authentication (idempotent)                                                                                                                                                                           | ✅     |
| API-AUTH-SIGN-OUT-003                                                  | After sign-out the session is invalidated: a subsequent get-session returns a null body, so further authenticated requests are prevented                                                                                                      | ✅     |
| API-AUTH-SIGN-OUT-004                                                  | Re-login succeeds after sign-out                                                                                                                                                                                                              | ✅     |
| API-AUTH-SIGN-OUT-005                                                  | Multiple sequential sign-out calls all return 200 OK (idempotent)                                                                                                                                                                             | ✅     |
| API-AUTH-LIST-SESSIONS-001                                             | Returns 200 OK with an array of active sessions for authenticated user                                                                                                                                                                        | ✅     |
| API-AUTH-LIST-SESSIONS-002                                             | Returns at least one session for the authenticated user                                                                                                                                                                                       | ✅     |
| API-AUTH-LIST-SESSIONS-003                                             | Returns 401 Unauthorized without authentication                                                                                                                                                                                               | ✅     |
| API-AUTH-LIST-SESSIONS-004                                             | Each session includes metadata fields (id, userId)                                                                                                                                                                                            | ✅     |
| API-AUTH-LIST-SESSIONS-005                                             | Only shows sessions for the current authenticated user (session isolation)                                                                                                                                                                    | ✅     |
| API-AUTH-LIST-SESSIONS-006                                             | Returns 401 Unauthorized after sign-out                                                                                                                                                                                                       | ✅     |
| API-AUTH-LIST-SESSIONS-007                                             | Each session includes creation and expiration timestamps                                                                                                                                                                                      | ✅     |
| API-AUTH-SESSION-MANAGEMENT-SESSION-INSPECTION-AND-SIGN-OUT-REGRESSION | User inspects current session, lists sessions, and signs out                                                                                                                                                                                  | ✅     |
| API-AUTH-SESSION-BINDING-001                                           | A browser upgrade keeps the session: when only the browser's version number in the User-Agent changes, the protected page, `/api/auth/get-session` and the records API all still answer signed in                                             | ✅     |
| API-AUTH-SESSION-BINDING-002                                           | A session presented from another browser product is refused by the page, and the redirect to the sign-in page expires exactly the cookies `/api/auth/sign-out` expires, so `/api/auth/get-session` then answers that browser as anonymous too | ✅     |
| API-AUTH-SESSION-BINDING-003                                           | The sign-in page reached after a refused session says "Your session ended — sign in to continue." in a status region, a visitor who never held a session sees no such notice, and signing in again opens the protected page at once           | ✅     |
| API-AUTH-SESSION-BINDING-004                                           | On a French sign-in page that notice reads « Votre session a pris fin — connectez-vous pour continuer. »                                                                                                                                      | ✅     |
| API-AUTH-SESSION-MARK-001                                              | Signing in sets a script-readable session mark beside the session cookie, for the same lifetime, holding something other than the session token, and the page drawn for that session names it; signing out clears both                        | ✅     |
| API-AUTH-SESSION-MARK-002                                              | A reader banned by a write to the database, her session row still in place, is answered by a page drawn as for a visitor: it names no session mark and clears the one her browser held                                                        | ✅     |

### A session stays with the browser that opened it

A session records the User-Agent of the browser that opened it, and a page refuses a cookie presented from another browser: a defence against a copied cookie. The reader's own browser keeps her session through an upgrade.

The comparison ignores the version numbers in the User-Agent: an upgrade keeps the session (`-001`), a different product or platform is still refused (`-002`). The page tier and the API middleware read one shared predicate, so they keep giving the same answer. A refusal answers like a sign-out for the browser: the redirect to the sign-in page expires the session cookies (`-002`), and the sign-in page tells the reader the session ended rather than showing a bare form (`-003`, `-004`, through the built-in `auth.sessionEnded` catalogue key, which an app can reword under `sovrium.auth.sessionEnded`).

Better Auth's own `/api/auth/get-session` is the reference the pages follow.

### The session mark follows the session cookie

The session cookie is `HttpOnly`, so a page cannot tell from its scripts whether the browser still holds the session a page kept in the tab was drawn under. Every answer that sets, renews or clears the session cookie therefore sets or clears a second cookie beside it, the session mark: a keyed one-way digest of the session, readable by the page, accepted as a credential by no route, set for the session cookie's lifetime (`-001`). Every page names the mark it was drawn under on its content region. A page answer drawn for nobody clears the mark the browser held, which is what happens when the session the browser still holds no longer stands: a reader banned by a write straight to the database keeps her session row, yet her next page is drawn as for a visitor and takes the mark away (`-002`). In-page navigation compares the two before showing anything it kept (the navigation story's criteria `-049` to `-051`). The cross-site, two-cookie, shared-cache and lifetime rules of the mark are covered by its unit tests.

### Implementation References

- API routes: `specs/api/paths/auth/get-session/get.json`, `specs/api/paths/auth/sign-out/post.json`, `specs/api/paths/auth/list-sessions/get.json`
- Schema: `src/domain/models/app/auth/`
- Session binding: `src/domain/models/app/auth/session-binding-validation.ts` (`isSessionBindingValid`), read by `src/infrastructure/server/hono-auth-context.ts` (pages) and `src/presentation/api/middleware/auth.ts` (API); the page redirect in `src/presentation/api/pages/page-render-pipeline.ts`
- Session mark: `src/presentation/api/middleware/session-mark.ts`, named on the page by `src/presentation/api/pages/page-partial.ts`
- Docs: `src/domain/models/app/auth/auth-sessions.docs.md` (the binding rule and the session mark)
- E2E spec: `specs/authentication/session-management/session-inspection-sign-out.spec.ts`

---

## US-AUTH-SESSION-MANAGEMENT-SESSION-REVOCATION: Session Revocation

**As a** developer,
**I want to** allow users to revoke individual sessions by token or revoke all other sessions except the current one,
**so that** users can selectively or comprehensively end sessions across devices when they suspect unauthorized access.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
```

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                      | Status |
| --------------------------------------------------------- | ------------------------------------------------------------------------------ | ------ |
| API-AUTH-REVOKE-SESSION-001                               | Returns 200 OK and revokes the specified session by token                      | ✅     |
| API-AUTH-REVOKE-SESSION-002                               | Returns 400 Bad Request when token field is missing from request               | ✅     |
| API-AUTH-REVOKE-SESSION-003                               | Returns 401 Unauthorized without authentication                                | ✅     |
| API-AUTH-REVOKE-SESSION-004                               | Returns 200 OK or 404 for non-existent session token (idempotent)              | ✅     |
| API-AUTH-REVOKE-SESSION-005                               | Returns 200 OK and revokes current session when target is current session      | ✅     |
| API-AUTH-REVOKE-OTHER-SESSIONS-001                        | Returns 200 OK and revokes all sessions except current one                     | ✅     |
| API-AUTH-REVOKE-OTHER-SESSIONS-002                        | Returns 401 Unauthorized without authentication                                | ✅     |
| API-AUTH-REVOKE-OTHER-SESSIONS-003                        | Returns 200 OK when no other sessions exist (current session preserved)        | ✅     |
| API-AUTH-REVOKE-OTHER-SESSIONS-004                        | Returns 200 OK and revokes all sessions across multiple devices except current | ✅     |
| API-AUTH-REVOKE-OTHER-SESSIONS-005                        | Only revokes sessions for the current user (other users' sessions unaffected)  | ✅     |
| API-AUTH-SESSION-MANAGEMENT-SESSION-REVOCATION-REGRESSION | User revokes specific sessions and bulk revokes other sessions                 | ✅     |

### Implementation References

- API routes: `specs/api/paths/auth/revoke-session/post.json`, `specs/api/paths/auth/revoke-other-sessions/post.json`
- Schema: `src/domain/models/app/auth/`
- E2E spec: `specs/authentication/session-management/session-revocation.spec.ts`

---

## US-AUTH-SESSION-MANAGEMENT-ADMIN-ROLE-UPDATE: Admin Role Update Session

**As a** developer,
**I want to** let an admin change another account's role while staying signed in as themselves, with the edited account feeling the new role on its next request,
**so that** changing a role never hands one person's session to another, and never needs the edited person to sign in again.

### Behaviour

`PATCH /api/auth/admin/users/{id}` (admin-only; a non-admin caller gets `404`) writes the new role to the account and answers `200`. Roles are read from the account on every request, so nothing else has to happen for the change to apply: the edited user's next request — on any device, with the session they already hold — is judged by the new role.

The response therefore sets **no session cookie**, on a loopback bind and on a public one alike. It does not issue the edited user's session, and it does not refresh the caller's.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                            | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-ADMIN-ROLE-UPDATE-001        | The role-update response sets no session cookie                                                                                      | ✅     |
| API-AUTH-ADMIN-ROLE-UPDATE-002        | After updating another account, the admin's next request is still authenticated as the admin, and can still use admin routes         | ✅     |
| API-AUTH-ADMIN-ROLE-UPDATE-003        | The edited user keeps their session, and their very next request is judged by the new role without signing in again                  | ✅     |
| API-AUTH-ADMIN-ROLE-UPDATE-004        | On a public bind (secure cookies), the response sets no session cookie under either name, and the admin stays signed in as the admin | ✅     |
| API-AUTH-ADMIN-ROLE-UPDATE-REGRESSION | An admin role update reaches the edited user and leaves every session where it was                                                   | ✅     |

### Implementation References

- Route: `src/presentation/api/auth/routes.ts` (`createAdminUserUpdateHandler`)
- Role read per request: `src/application/use-cases/tables/user-role.ts` (`getUserRole`)
- Cookie posture: `src/infrastructure/auth/better-auth/auth.ts` (`buildAdvancedConfig`)
- E2E spec: `specs/authentication/session-management/admin-role-update-session.spec.ts`

---

## US-AUTH-SESSION-MANAGEMENT-SESSION-LIMITS: Session Limits and Breached Passwords

**As a** developer of an app that holds sensitive records,
**I want to** end sessions after a period of inactivity or a fixed time, keep one session per account, and refuse passwords known from data breaches,
**so that** a forgotten browser, a second sign-in elsewhere or a leaked password does not leave the app open.

### Configuration

```yaml
auth:
  sessions:
    idleTimeout: 30m
    absoluteTimeout: 12h
    single: true
  strategies:
    - type: emailAndPassword
      rejectBreachedPasswords: true
```

```bash
SOVRIUM_BREACHED_PASSWORDS_FILE=/srv/pwned/pwned-passwords-sha1-ordered-by-hash.txt
# or a range service, of which only the first five characters of a password's SHA-1 are sent
SOVRIUM_BREACHED_PASSWORDS_RANGE_URL=https://api.pwnedpasswords.com/range/
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                           | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SESSION-LIMITS-001        | Validation refuses a session limit that is not a whole number of minutes, hours or days, an idle timeout under 5 minutes, an absolute timeout under 15 minutes, and an absolute timeout that is not longer than the idle one, naming the key                                                                                                                        | ✅     |
| API-AUTH-SESSION-LIMITS-002        | A session nobody has used for longer than the idle timeout has ended: the protected page sends its reader to sign in with the session-ended notice, the records API answers as for a visitor, the session endpoint answers a null body, and the session is deleted, while a session used within the timeout keeps working                                           | ✅     |
| API-AUTH-SESSION-LIMITS-003        | A session opened longer ago than the absolute timeout has ended however recently it was used, while a session opened within it keeps working                                                                                                                                                                                                                        | ✅     |
| API-AUTH-SESSION-LIMITS-004        | With one session per account, a sign-in in a second browser ends the first browser's session, whether the second sign-in uses a password or a mailed sign-in link, and the account's own session list then holds one session                                                                                                                                        | ✅     |
| API-AUTH-SESSION-LIMITS-005        | With one session per account and two-step verification, the password alone ends nothing: the first browser's session keeps working until the second browser confirms its code, and then ends                                                                                                                                                                        | ✅     |
| API-AUTH-SESSION-LIMITS-006        | With one session per account, an administrator acting as a person neither ends that person's session nor has her session ended when the person signs in again                                                                                                                                                                                                       | ✅     |
| API-AUTH-SESSION-LIMITS-007        | An open live connection is closed when its session ends, by a newer sign-in or by the idle timeout, and receives no change made after that                                                                                                                                                                                                                          | ✅     |
| API-AUTH-SESSION-LIMITS-008        | Turning the limits on judges sessions opened before them from the next request: with one session per account, an account's older session ends and its most recent one keeps working; with an idle timeout, a session last used two hours ago ends; and the person signs in again at once                                                                            | ✅     |
| API-AUTH-SESSION-LIMITS-009        | An API key keeps working after the session it was created in has ended by the idle timeout or by a newer sign-in                                                                                                                                                                                                                                                    | ✅     |
| API-AUTH-SESSION-LIMITS-010        | A sign-in that ends the account's other session is recorded in the audit log as the account's own act with the number of sessions it ended, then reaches the security event stream as `auth.session.replaced`; a session that later times out records nothing; no entry or event holds the password                                                                 | ✅     |
| API-AUTH-SESSION-LIMITS-011        | A sign-up with a password on the breach list is refused with 400 `PASSWORD_BREACHED` and the sentence "This password has appeared in a data breach. Choose another one.", the same answer whether or not the address already has an account, leaving no account and sending no email; the sign-up page shows that sentence; and a password not on the list signs up | ✅     |
| API-AUTH-SESSION-LIMITS-012        | Every other road that sets a password refuses one on the breach list in the same way: a password change, a password reset, an accepted invitation, an administrator's account creation and password reset, and the account-creating automation action; a password set before the check was turned on keeps signing in                                               | ✅     |
| API-AUTH-SESSION-LIMITS-013        | With a range service, only the first five characters of the password's SHA-1 are sent, with padding asked for, and a password whose remainder the service lists is refused; when the service fails or does not answer, the password is refused with 400 `PASSWORD_CHECK_UNAVAILABLE` and "We could not check this password right now. Try again in a moment."       | ✅     |
| API-AUTH-SESSION-LIMITS-014        | The server refuses to start with the breach check on and no list named, naming both variables; with a list file that is missing or not ordered by hash, naming the file variable; and with a range service that is neither `https` nor on this machine, naming the range variable                                                                                   | ✅     |
| API-AUTH-SESSION-LIMITS-015        | A first administrator whose password is on the breach list is created and can sign in, and every start prints a warning naming `AUTH_ADMIN_PASSWORD` and never its value                                                                                                                                                                                            | ✅     |
| API-AUTH-SESSION-LIMITS-016        | `sovrium seed` refuses accounts whose seed password is on the breach list, exiting 1 with a message naming `SOVRIUM_SEED_PASSWORD` and never its value, and creates no account                                                                                                                                                                                      | ✅     |
| API-AUTH-SESSION-LIMITS-017        | A sign-up refused for a breached password reaches the security event stream as `auth.password.breached` with the outcome `failure`, records no audit entry, and neither the event nor the audit log holds the password, its SHA-1, the first five characters of that SHA-1, or the address that was typed                                                           | ✅     |
| API-AUTH-SESSION-LIMITS-018        | With an emailed code configured, a password reset by emailed code refuses a password on the breach list in the same way, and the code still resets the password to one that is not on the list                                                                                                                                                                      | ✅     |
| API-AUTH-SESSION-LIMITS-019        | Under an idle timeout, a session opened with "don't remember me" (the one an accepted invitation opens, or a sign-in that asks for it) records its use like any other: used within the timeout it keeps working past the timeout counted from its sign-in, and left unused for longer it ends                                                                       | ✅     |
| API-AUTH-SESSION-LIMITS-020        | A session ended by its absolute or idle timeout closes its open app connection within the 30-second re-check, even when no request carries the session after it ended                                                                                                                                                                                               | ✅     |
| API-AUTH-SESSION-LIMITS-021        | With one session per account, a single sign-on in a second browser ends the account's single sign-on session in the first browser, and the account's own session list then holds one session                                                                                                                                                                        | ✅     |
| API-AUTH-SESSION-LIMITS-022        | With the breach check on, claiming the first administrator with the one-time token refuses a password on the breach list with 400 `PASSWORD_BREACHED` and creates no account, and the token still claims with a password that is not on the list                                                                                                                    | ✅     |
| API-AUTH-SESSION-LIMITS-023        | With the breach check on, `sovrium admin create` given a password on the breach list creates the administrator and prints a warning that the password has appeared in a data breach, never the password itself                                                                                                                                                      | ✅     |
| API-AUTH-SESSION-LIMITS-024        | A range service address written without its trailing slash is read as if it had one: the service is asked for `/range/` followed by the five characters, and a password it lists is refused                                                                                                                                                                         | ✅     |
| API-AUTH-SESSION-LIMITS-025        | The breach check answers only a caller the endpoint would let through: a password change with no session, or an administrator password reset by a member, gets the same answer whether the password is on the list or not, and neither reaches the security event stream nor asks the range service                                                                 | ✅     |
| API-AUTH-SESSION-LIMITS-026        | A password sign-in or sign-up holding a name the route does not know, `remember` for `rememberMe`, is refused with `400` naming it and opens no session and no account, and `rememberMe: false` opens a session the browser forgets                                                                                                                                 | ✅     |
| API-AUTH-SESSION-LIMITS-REGRESSION | Sessions end on time and one per account, and breached passwords are refused on every road                                                                                                                                                                                                                                                                          | ✅     |

### What counts, and what does not

- **A use** is a request carrying the session that the server answers as signed in, on a page or the API, including the requests an open page makes on its own (refreshing its data, reopening its live connection). Messages on an open live connection are not uses. Use is recorded at most once a minute, so a session can outlive its idle timeout by up to a minute.
- **"Don't remember me"** only makes the cookie end when the browser closes. On the server such a session (the one an accepted invitation opens, or a sign-in that asks for it) records its use and ends by the same limits as any other.
- **A password sign-in takes** `email`, `password`, `rememberMe`, `callbackURL`, and the `oauth_query` a connected client's request travels in. **A password sign-up takes** those, `name`, `image`, and the fields the app gives its accounts. Any other name answers `400` naming it, before the password is looked at, and opens no session and no account.
- **Live connections** close at once when a session is signed out or replaced, and within the 30-second re-check when it ends by a timeout, whatever stream they are: record subscriptions, the app connection or presence.
- **Not sessions**: API keys, OAuth access and refresh tokens, and the key the command-line sign-in mints keep their own lifetimes; the limits do not end them.
- **One session per account** applies to every road that opens a session: a password, a mailed sign-in link or code, a passkey, a social provider, single sign-on, the second step of two-step verification, a sign-up or an address confirmation that signs in, an accepted invitation, and a password chosen from a claimed domain's link. An administrator's impersonation is outside it.
- **Breached passwords** are checked where a password is set, never at sign-in: a password set before the check keeps working. Every road that sets one is checked, the reset by emailed code and the first administrator's claim included; `sovrium admin create` warns instead, as for the first administrator's environment password. A password the engine generates is not checked, which covers `sovrium admin reset-password`. The check fails closed: a list that cannot be read, or a range service that fails or takes longer than 3 seconds, refuses the password.
- **Only callers the endpoint lets through are checked**: outside a sign-up, a call the endpoint would refuse for its session or its permissions gets that answer, whatever the password.
- **The first administrator** is never locked out by the check: a breached `AUTH_ADMIN_PASSWORD` is warned about at every start.

#### Unit-level contracts (covered by unit tests, not E2E)

- The session limits are judged at the one seam every request's session goes through, so the page tier, the API middleware, the session endpoint and the live-connection handshake give the same answer; a road added later reads the same seam.
- The "one session per account" rule runs where a session is created, never per sign-in route: a unit contract enumerates the roads of the list above and holds each to it, and holds the impersonation session outside it.
- The breach file is read by a binary search whose reads are bounded per lookup; a file of any size is never loaded whole; lines are compared in any letter case.
- The breach check runs on the one password-setting seam of the auth library and on the engine's own password writes (`set-user-password`, the automation action, `sovrium seed`, the bootstrap administrator), enumerated by a unit contract.
- A password, its SHA-1 and its five-character prefix never reach a log line, an audit entry or a security event.
- The census of the auth library's endpoints loads every plugin that can set a password (email and password, administrator, emailed code, invitations, and phone number or username when present), so a password-setting endpoint a loaded plugin adds is classified or the contract fails.
- `auth.password.breached` is emitted once for every refused password on every road, the engine's own included (an accepted invitation, the account-creating automation action, `sovrium seed`, the first administrator's claim).
- With one session per account, the replacement is judged by one query asking whether the account holds a newer session that is not an impersonation, with no cap on how many sessions it holds.
- The realtime re-check judges the session limits for every connection, through the judgement the session read uses, including connections that bind no re-check of their own.
- A range service address is read with a trailing slash whether or not one was written.

### Implementation References

- **Schema**: `src/domain/models/app/auth/sessions.ts` (`AuthSessionsSchema`), `src/domain/models/app/auth/strategies/strategy.ts` (`rejectBreachedPasswords`)
- **Decision**: DEC-1455, amended by DEC-1468
- E2E spec: `specs/authentication/session-management/session-limits-and-breached-passwords.spec.ts`

---

## Regression Tests

| Spec ID                                                                  | Workflow                                                                           | Status |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------ |
| `API-AUTH-SESSION-MANAGEMENT-SESSION-INSPECTION-AND-SIGN-OUT-REGRESSION` | User inspects current session, lists sessions, and signs out                       | `[x]`  |
| `API-AUTH-SESSION-MANAGEMENT-SESSION-REVOCATION-REGRESSION`              | User revokes specific sessions and bulk revokes other sessions                     | `[x]`  |
| `API-AUTH-ADMIN-ROLE-UPDATE-REGRESSION`                                  | An admin role update reaches the edited user and leaves every session where it was | `[x]`  |
| `API-AUTH-SESSION-LIMITS-REGRESSION`                                     | Sessions end on time and one per account, and breached passwords are refused       | `[x]`  |

---

## Coverage Summary

| User Story                                                 | Title                                 | Spec Count            | Status   |
| ---------------------------------------------------------- | ------------------------------------- | --------------------- | -------- |
| US-AUTH-SESSION-MANAGEMENT-SESSION-INSPECTION-AND-SIGN-OUT | Session Inspection & Sign-Out         | 23                    | Complete |
| US-AUTH-SESSION-MANAGEMENT-SESSION-REVOCATION              | Session Revocation                    | 10                    | Complete |
| US-AUTH-SESSION-MANAGEMENT-ADMIN-ROLE-UPDATE               | Admin role update session integrity   | 4                     | Complete |
| US-AUTH-SESSION-MANAGEMENT-SESSION-LIMITS                  | Session limits and breached passwords | 26                    | Complete |
| **Total**                                                  |                                       | **63 + 4 regression** |          |
