# Self-Service API Keys

> **Feature Area**: Authentication — Self-Service API Keys
> **Schema**: `src/domain/models/app/auth/api-keys.ts` (`auth.apiKeys`), plugin wrapper at `src/infrastructure/auth/better-auth/plugins/api-key.ts`
> **API Routes**: `POST /api/auth/api-key/create`, `GET /api/auth/api-key/list`, `GET /api/auth/api-key/get`, `POST /api/auth/api-key/delete`
> **E2E Spec**: `specs/authentication/api-keys.spec.ts`
> **Status**: `[x]` Complete. A banned owner's key does not authenticate, and an unban restores it (`-010`..`-012`, `-BAN-REGRESSION`): see "Account standing (D11)". `-014` holds the write door and `/mcp` to the same rule as the read, and every door a key opens asks the same standing question as a hosted form, a ban whose end date has passed included (`-015`).

---

## US-AUTH-API-KEYS: A signed-in user mints, uses and revokes their own API keys

**As a** developer whose users need to call a Sovrium app from CI, a script, or another service,
**I want to** let each signed-in user create, list and revoke their **own** long-lived API keys and authenticate `/api/*` requests with them,
**so that** automation can reach the API without a browser session, without a shared secret, and without any user being able to mint credentials for anybody else.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true
```

`auth.apiKeys` is a bare boolean. Omitting it (the default) leaves the
`/api/auth/api-key/*` endpoints unmounted — they answer **404**, like every
other optional auth plugin.

### How It Works

1. A signed-in user POSTs to `/api/auth/api-key/create` **from the browser**,
   carrying their session cookie. The plaintext key is in that response and in
   **no other response, ever**.
2. Only a SHA-256 hash of the key is stored. The issued value is
   unrecoverable from the database.
3. The caller sends the key as `x-api-key: <key>` on requests to `/api/*`.
   Sovrium's existing `authMiddleware` forwards the raw request headers to
   `auth.api.getSession(...)`, and the plugin's `before` hook turns a valid key
   into a session bound to the key's owner. **No change to
   `src/presentation/api/middleware/auth.ts` is required** (see "Session resolution" below).
4. Revoking a key deletes the row; the next request carrying it is rejected.
   A revoked or expired key leaves a trace for 30 days (D16), so its owner can
   see that a client still presents it.

### Settled decisions

| Ref     | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D4**  | **Self-service only.** A user manages only their own keys. There is no admin-manages-others path; every read and write is scoped to `session.user.id`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **D6**  | The console surface is its own page at `/_admin/api-keys`. `/_admin/api` keeps a one-line pointer and gains **no** write — it is a config-reflection surface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **D10** | **No client-supplied permissions.** A key inherits its creator's role, applied server-side via `permissions.defaultPermissions(referenceId)`. A client-supplied `permissions` value is never honoured.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **D11** | **Account standing is checked LIVE, on every keyed request.** A ban SUSPENDS the owner's keys — they stop authenticating immediately, on every ban route — and an unban restores them. The key row is never destroyed by a ban. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **D12** | **A key expires one year after it is minted unless the create request asks for a shorter or longer life within the allowed range.** A credential nobody remembers holding stops working on its own; a job that needs one for longer mints a replacement.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **D14** | **On `/api/auth/*` a key reaches exactly two routes: reading its own session (`GET /api/auth/get-session`) and revoking itself (`POST /api/auth/api-key/delete` naming its own id).** Every other route there answers 404 to a keyed request, whoever owns the key, and changes nothing: a key mints no key, lists, reads, edits or revokes no other key, enrols no passkey, changes no profile, address, sign-in method or two-step setting, approves no device and ends no session. Revoking a leaked key therefore ends the access it gave. A password reset, and turning on two-step verification, revoke every key of the account (`password-recovery.md`, `two-factor-auth.md`). |
| **D15** | **The account is told when a key is added.** Its address receives a notice naming the key, saying when, and saying what to do if it was not them: revoke the key and change the password. The notice never carries the key.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **D13** | **A key never reaches the account-management or organisation endpoints.** `/api/auth/admin/*` (roles, bans, impersonation, the user list, invitations, created and removed accounts) and every change under `/api/auth/organization/*` answer 404 to a request authenticated by a key, whoever owns it. Those acts need a signed-in administrator; Sovrium's own `PUT /api/admin/users/:userId/groups` keeps accepting an administrator's key.                                                                                                                                                                                                                                         |
| **D16** | **A dead key leaves a trace its owner can read.** A revoked or expired key is kept for 30 days as a tombstone apart from the live keys: its name, when and why it stopped working, how many requests have since presented it and when the last one did. It never authenticates; `GET /api/auth/api-key/list?includeRevoked=true` lists the owner's tombstones and nobody else's; a key that never existed records nothing; removing the account deletes them; no activity-log event is written per refused request (DEC-1694 points 6 and 7).                                                                                                                                          |

### Acceptance Criteria

> **Status legend**: `⏳` RED (spec written, feature absent) — `✅` GREEN (implemented + passing).

| Spec ID                          | Criterion                                                                                                                                                                                                                                  | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-API-KEYS-001            | Creating a key returns the plaintext value exactly once; neither `list` nor `get` ever returns it again                                                                                                                                    | ✅     |
| API-AUTH-API-KEYS-002            | The stored `key` column is the SHA-256/base64url hash of the issued key, never the issued value itself (asserted against the database)                                                                                                     | ✅     |
| API-AUTH-API-KEYS-003            | A valid key authenticates a request to `/api/*` when sent as `x-api-key`, from a context carrying no session cookie                                                                                                                        | ✅     |
| API-AUTH-API-KEYS-004            | After the key is revoked, the identical request is rejected with 401                                                                                                                                                                       | ✅     |
| API-AUTH-API-KEYS-005            | A user's `list` returns only their own keys, and a revoke aimed at another user's key leaves that key intact                                                                                                                               | ✅     |
| API-AUTH-API-KEYS-006            | A member supplying a `permissions` payload does not obtain an escalated key; no stored key of theirs carries the requested grant                                                                                                           | ✅     |
| API-AUTH-API-KEYS-007            | On the call path Sovrium uses, the server-only-property guard and the cross-user `userId` guard are both armed and no key is created for another user                                                                                      | ✅     |
| API-AUTH-API-KEYS-008            | `x-api-key` is the sole credential header; the same key presented as `Authorization: Bearer` does not authenticate                                                                                                                         | ✅     |
| API-AUTH-API-KEYS-009            | Without `auth.apiKeys`, the `/api/auth/api-key/*` endpoints answer 404 and no key authenticates                                                                                                                                            | ✅     |
| API-AUTH-API-KEYS-010            | Banning the owner via `POST /api/auth/admin/ban-user` rejects the identical keyed request with 401, and leaves the key row in place                                                                                                        | ✅     |
| API-AUTH-API-KEYS-011            | Banning the owner via the `auth/banUser` automation action rejects the identical keyed request with 401                                                                                                                                    | ✅     |
| API-AUTH-API-KEYS-012            | Unbanning the owner restores the same key: a ban suspends a credential, it does not destroy it                                                                                                                                             | ✅     |
| API-AUTH-API-KEYS-013            | Demoting the owner narrows what the key may read (404 on an admin-only table) without de-authenticating it (200 on an open one)                                                                                                            | ✅     |
| API-AUTH-API-KEYS-014            | A banned owner's key is refused with 401 on a records read, a records write (nothing is filed) and at `/mcp`, and lifting the ban opens all three again                                                                                    | ✅     |
| API-AUTH-API-KEYS-015            | A ban whose end date has passed no longer refuses the owner's key on the records API or at `/mcp`, as it no longer refuses a hosted form acting for her                                                                                    | ✅     |
| API-AUTH-API-KEYS-016            | A key minted without an expiry expires one year after it is created, and a key whose expiry has passed no longer authenticates                                                                                                             | ✅     |
| API-AUTH-API-KEYS-017            | An administrator's key is refused on the account-management endpoints with 404 and changes nothing, while the same administrator's session is admitted and the key still reads records                                                     | ✅     |
| API-AUTH-API-KEYS-018            | A key is refused with 404 on every organisation and group change, even when its owner holds an owner membership, and nothing is written                                                                                                    | ✅     |
| API-AUTH-API-KEYS-019            | An administrator's key cannot invite anyone: the invitation answers 404 and no account is created for the address it names                                                                                                                 | ✅     |
| API-AUTH-API-KEYS-020            | A key is refused with 404 on a notification preference whoever owns it, and nothing is stored, while the administrator's session still sets it                                                                                             | ✅     |
| API-AUTH-API-KEYS-021            | A key is refused with 404 on the account deletion request and nothing is stored or mailed for it, while the owner's session is admitted                                                                                                    | ✅     |
| API-AUTH-API-KEYS-022            | On the account routes a key reads its own session and revokes itself (200 both), and once revoked it no longer authenticates                                                                                                               | ✅     |
| API-AUTH-API-KEYS-023            | A key never mints, lists, reads, edits or revokes another key: each answers 404 and the owner keeps exactly the keys she had, the other key still authenticating                                                                           | ✅     |
| API-AUTH-API-KEYS-024            | A key is refused with 404 on every account-security route (profile, two-step verification, linked sign-in methods, sessions, address change, device sign-in, sign-out) and the account, its sessions and its sign-in methods are unchanged | ✅     |
| API-AUTH-API-KEYS-025            | Adding a key emails the account a notice naming the key and saying what to do if it was not them (revoke it, change the password), and the key itself is nowhere in the message                                                            | ✅     |
| API-AUTH-API-KEYS-026            | Revoking a key leaves a trace its owner alone can list with `includeRevoked`: the key's name, when it was revoked and why, and no refused use yet; the plain list is unchanged                                                             | ✅     |
| API-AUTH-API-KEYS-027            | Each request presenting a revoked key is refused with 401, on the records API and at `/mcp`, and the owner's trace counts every refused use and the last one's time                                                                        | ✅     |
| API-AUTH-API-KEYS-028            | An expired key leaves the same trace, marked expired, and its refused uses are counted                                                                                                                                                     | ✅     |
| API-AUTH-API-KEYS-029            | A key that never existed is refused with 401 and records nothing for anybody                                                                                                                                                               | ✅     |
| API-AUTH-API-KEYS-030            | Thirty days after a key stopped working its trace is gone and a request presenting it records nothing, while a younger trace is still listed                                                                                               | ✅     |
| API-AUTH-API-KEYS-031            | Removing the account deletes every trace of its keys                                                                                                                                                                                       | ✅     |
| API-AUTH-API-KEYS-REGRESSION     | A user completes the full workflow: create, use, scope-check, escalation-refusal, revoke                                                                                                                                                   | ✅     |
| API-AUTH-API-KEYS-BAN-REGRESSION | An operator bans an account and its key stops working, an unban restores it, the automation route behaves identically, and a demotion narrows without de-authenticating                                                                    | [ ]    |

### Design notes

#### The call path: browser → Better Auth, never a server-side `auth.api.createApiKey`

`@better-auth/api-key@1.7.2` guards `createApiKey` like this:

```js
const isClientRequest = ctx.request || ctx.headers
if (isClientRequest && (… || permissions !== undefined || remaining !== null))
  throw APIError.from('BAD_REQUEST', API_KEY_ERROR_CODES.SERVER_ONLY_PROPERTY)
if (ctx.request && ctx.body.userId !== undefined)
  throw APIError.from('UNAUTHORIZED', API_KEY_ERROR_CODES.UNAUTHORIZED_SESSION)
```

and then, still inside the same handler:

```js
} else if (isClientRequest) {
  if (!session?.user.id) throw APIError.from('UNAUTHORIZED', …)
  referenceId = session.user.id            // ← ownership FORCED to the session
}
```

So on a request that carries either `ctx.request` or `ctx.headers`, **D4 and
D10 are enforced upstream** — ownership is forced to the session user and a
client-supplied `permissions` is a hard 400.

**The client path.** The console POSTs to `/api/auth/api-key/create` from the
browser with the session cookie, so both guards apply. No Sovrium route wraps
it, and no server-side `auth.api.createApiKey` call mints a key a caller
described. `API-AUTH-API-KEYS-007` holds that: it asserts that the ownership
rule and the refusal of a client-supplied `permissions` are in force.

#### Where `defaultPermissions` is wired

In the plugin wrapper, `src/infrastructure/auth/better-auth/plugins/api-key.ts`:

```ts
apiKey({
  permissions: {
    defaultPermissions: async (referenceId) => permissionsForRole(await getUserRole(referenceId)),
  },
})
```

`defaultPermissions` accepts `Statements | ((referenceId, ctx) => Awaitable<Statements>)`.
The function form receives the owner id, which is the D10 mechanism: the role
lookup happens server-side, from the id the plugin already resolved, and no
request field reaches it. Note the precedence in the plugin —
`permissionsToApply = permissions ? … : defaultPermissions ? … : undefined` —
a client-supplied `permissions` **wins** if it ever arrives. It cannot arrive
on the client path (400), which is the second reason the call-path decision is
load-bearing rather than stylistic.

The plugin wrapper follows `buildTwoFactorPlugin` for the gate shape and is
registered in `buildAuthPlugins` in `src/infrastructure/auth/better-auth/auth.ts`.
It is gated on `authConfig?.apiKeys`, so an app that does not declare the key
does not mount the plugin.

#### Account standing (D11): a standing check, read at validation time

A banned owner's key does not authenticate (DEC-089). The guard is
`rejectBannedOwner` in
`src/infrastructure/auth/better-auth/plugins/api-key.ts`, a wrapper around the
plugin's `before` hook. It answers the `UNAUTHORIZED` shape of any bad key and
leaves the key row untouched.

| Control          | On the API-key path                                    |
| ---------------- | ------------------------------------------------------ |
| Account deletion | FK cascade on `reference_id`, on both dialects         |
| Role demotion    | the role is resolved live per request (`-013` pins it) |
| Ban              | the standing check (`-010` to `-012`)                  |
| Session binding  | none: there is no session row to bind to               |

The rule it follows: _a credential that authenticates outside the
session-creation pipeline does not run the session-creation hooks, so every
account control needs its own check in the key-validation path._

Three reasons it is a **standing check** and not a delete-the-keys cascade
fired on ban:

1. **No write-ordering window.** The check is read live at validation time.
2. **It covers every ban route by construction**: the admin endpoint and the
   `auth/banUser` automation action (`-010` and `-011`), and any route added
   later.
3. **A ban is reversible; destroying credentials is not.** Better Auth models
   ban as reversible state and auto-clears it on `banExpires`. `-012` pins the
   restoration.

**Status: 401.** The credential fails to AUTHENTICATE, so the request is
indistinguishable from a credential-less one, which `-003` already pins at 401,
as does a revoked key in `-004`. S1's 404-for-unauthorized rule governs
**object-level** authorization — a different question, asserted separately by
`-013`, where a demoted owner's key gets 404 on a table it may not read while
still getting 200 on one it may.

**Treat a NULL `banned` column as not-banned.** `unbanUser` writes an explicit
`false`, but a never-banned row is `NULL` on both dialects.

**Lifetime (D12):** a key expires one year after it is minted by
default. Better Auth's `keyExpiration.defaultExpiresIn` is read in SECONDS
(`getDate(defaultExpiresIn, "sec")`), so the value Sovrium passes is
`365 * 24 * 60 * 60`. A key with no recorded expiry stands until it is revoked.

#### Show-once display

See `US-ADMIN-CONSOLE-DASHBOARD-API-KEYS`. The credential must be rendered once, be
copyable, be explicitly acknowledged, and be gone from the DOM afterwards. The
declarative `onSuccess` vocabulary cannot express this: `toast.message` and
`status.message` interpolate configured `$variable` references, not response
fields, so neither can reach `response.key` at all — and `status` writes into a
`role="status"` live region, which a screen reader would read the secret aloud
from. So the credential is shown by an island of its own.

#### Storage

The plugin's model name is `apikey`. The Drizzle table is **infrastructure**:
`auth.api_key` under Postgres (`authSchema.table('api_key', …)`) and a flat
`api_key` under SQLite, matching how `two_factor` is declared in
`schema-tables.ts`. `API-AUTH-API-KEYS-002` reads `auth.api_key` directly, so
that physical name is part of the contract.

### Implementation References

- **Config schema**: `src/domain/models/app/auth/api-keys.ts` (`AuthApiKeysConfigSchema`), wired at `src/domain/models/app/auth/index.ts` (`apiKeys`)
- **Plugin wrapper**: `src/infrastructure/auth/better-auth/plugins/api-key.ts` — registered in `buildAuthPlugins` (`src/infrastructure/auth/better-auth/auth.ts`). **The D11 standing check lives here**, as `rejectBannedOwner` decorating the vendor's `before` hook.
- **Dependency**: `@better-auth/api-key@1.7.2` — pinned exactly, matching the `better-auth` / `@better-auth/core` pins
- **Ban routes the check covers**: `POST /api/auth/admin/ban-user` (Better Auth admin plugin) and the `auth/banUser` automation action (`src/application/use-cases/automations/action-handlers/auth.ts` → `AuthRepository.banUser`)
- **Session resolution (unchanged)**: `src/presentation/api/middleware/auth.ts` — the non-Bearer branch already forwards `c.req.raw.headers`, which is all the plugin's `before` hook needs
- **Plugin docs**: https://better-auth.com/docs/plugins/api-key
- **Console surface**: `US-ADMIN-CONSOLE-DASHBOARD-API-KEYS` (`docs/user-stories/as-business-admin/admin/console/dashboard/api-keys.md`)
- **E2E Spec**: `specs/authentication/api-keys.spec.ts`

---

## Regression Tests

| Spec ID                            | Workflow                                                                                                                                                                | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `API-AUTH-API-KEYS-REGRESSION`     | A user creates a key, authenticates with it, is scoped to their own keys, is refused an escalation, and revokes                                                         | `[x]`  |
| `API-AUTH-API-KEYS-BAN-REGRESSION` | An operator bans an account and its key stops working, an unban restores it, the automation route behaves identically, and a demotion narrows without de-authenticating | `[x]`  |

Two regressions, deliberately. Folding the ban steps into the first would mean
changing its fixture (an `adminBootstrap` operator and an admin-only table)
underneath eight steps that currently prove the shipped feature works.
Regression coverage is collective across a file's `@regression` tests.

---

## Coverage Summary

| Area                              | Specs | Status |
| --------------------------------- | ----- | ------ |
| Lifecycle (create / use / revoke) | 3     | ✅     |
| Secret handling (show-once, hash) | 2     | ✅     |
| Authorization (D4, D10)           | 3     | ✅     |
| Surface gating (header, opt-in)   | 2     | ✅     |
| Account standing (D11 ban/unban)  | 3     | ✅     |
| Account standing (role demotion)  | 1     | ✅     |
