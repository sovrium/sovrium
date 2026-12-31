# US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS: Connect / reconnect / disconnect an oauth2 connection from the admin dashboard

> **Feature Area**: Admin Dashboard API — App Connections (the operator connect/reconnect/disconnect actions)
> **Schemas**:
>
> - API connections (read shape reused for the disconnect-verification path) — `src/domain/models/api/admin/connections/connections.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`connection.authorized` / `connection.disconnected`)
>
> **API Routes**:
>
> - `POST /api/admin/connections/:id/authorize`
> - `GET /api/admin/connections/:name/callback`
> - `POST /api/admin/connections/:id/disconnect`
>
> **E2E Specs**: `specs/admin/connections/connections-actions.spec.ts`
> **Status**: `[x]` Complete
> **Powers**: the Connections directory's **Connecter / Reconnecter / Déconnecter** actions in the operator console — the Zapier-style OAuth2 connect flow for an `oauth2` connection.

---

## Overview

The mutating sibling of the read-only **App Connections** viewer
(`US-ADMIN-CONNECTIONS-CONNECTIONS`). The read story answers _"what connections
exist and are their tokens healthy"_; **this** story is the operator's
hands-on **connect / reconnect / disconnect** control for an `oauth2`
connection. An operator opens the connections directory, sees an oauth2
connection in the `disconnected`/`expired` state, clicks **Connecter**,
completes the provider consent screen, lands back on the dashboard with the
connection now `active`, and can later click **Déconnecter** to revoke and
delete the stored tokens.

This is the admin-tier equivalent of the per-user OAuth2 flow at `/api/connections/:name/{authorize,callback,disconnect}` (which serves
`scope: user` connections, where any authenticated user authorizes their OWN
token). The admin-tier flow here serves `scope: app` connections — a single
shared connection the operator (the admin, or an app's own top role) manages on
behalf of the whole app.

### Why this is its own story

The viewer (`connections.md`) is read-only. The connect flow has its own three-endpoint contract, its own audit events (`connection.authorized` / `connection.disconnected`), and a **write-tier** posture distinct from the read viewer, so the actions earn a dedicated endpoint family and spec file.

### Three endpoints, two keying strategies

| Endpoint                                     | Keyed by      | Why                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/admin/connections/:id/authorize`  | **id** (uuid) | Operator-initiated from the dashboard, where the runtime `system.connections.id` is already in hand (the dashboard island reads the list first). Returns 200 JSON `{ authorizationUrl }` — NOT a 302 — so the island opens the URL itself (a fetch can't follow a cross-origin OAuth redirect).        |
| `GET /api/admin/connections/:name/callback`  | **name**      | The URL the PROVIDER redirects to. It must be config-stable across restarts (registered as an authorized redirect URI on the OAuth client). The connection NAME is declared in `app.connections` and never changes; the runtime uuid is regenerated on each boot, so it CANNOT be in the redirect_uri. |
| `POST /api/admin/connections/:id/disconnect` | **id** (uuid) | Operator-initiated; the uuid is known from the list, same as authorize.                                                                                                                                                                                                                                |

### The connect flow (authorize → consent → callback → token exchange)

1. **authorize** (`POST …/:id/authorize`) — the handler resolves the connection by
   uuid, generates a CSRF `state` + a PKCE `code_verifier` (S256), persists both server-side keyed to the operator (via `OAuthStateStore`), and
   returns **200 JSON `{ authorizationUrl }`**. The URL is the provider's
   `authorizationUrl` with `client_id`, `scope`, `redirect_uri` (the name-keyed
   callback), `state`, `code_challenge`, `code_challenge_method=S256`, and the
   connection's `extraAuthParams` appended.
2. **consent** — the dashboard island opens `authorizationUrl`; the operator
   approves on the provider's consent screen; the provider 302-redirects to the
   name-keyed callback with `?code=…&state=…`.
3. **callback** (`GET …/:name/callback`) — the handler validates the `state`
   against the stored entry (rejecting a forged/unknown/expired state with **400**
   before any token request — the CSRF/replay tripwire), exchanges the `code` +
   stored PKCE `code_verifier` for tokens at the provider `tokenUrl`, **encrypts**
   the access + refresh tokens at rest, persists them in `system.connection_tokens`
   (keyed by `connectionId` + `userId`), and **302-redirects to
   `/_admin/connections`** so the operator lands back on the dashboard.

### Disconnect

`POST …/:id/disconnect` — best-effort **revokes** the token at the provider
(where a revocation endpoint is known) then **deletes** the stored
`system.connection_tokens` row(s) for the connection, returning the connection to
the unconnected state (`tokenCount === 0`). Returns **200 JSON
`{ success: true }`**. A subsequent read of `GET /api/admin/connections` shows the
connection's `tokenCount` back to `0`.

### ⛔ Security posture (the standing rules this story enforces)

This story handles secret material end-to-end, so it is the security-critical
member of the connections family:

- **Tier-aware admin guard (S1)** — the three endpoints gate on the admin
  **TIER** (`requireAdminTier`), which admits an app's own top role under any name, not only the literal `admin`. `member` +
  unauthenticated callers receive **404** (anti-enumeration — never 401/403).
  The ALLOW side is proved by the
  round-trip running under a bootstrapped admin, the REJECT side by the member +
  unauth 404 spec.
- **CSRF state** — every authorize generates a non-empty `state`; the callback
  refuses any `state` that does not match a stored, operator-keyed entry (400).
- **PKCE S256** — the authorize URL carries `code_challenge` +
  `code_challenge_method=S256`; the verifier stays server-side and accompanies the
  token exchange.
- **redirect_uri allowlist** — the redirect_uri is the config-declared,
  name-keyed admin callback (registered on the OAuth client); it is never
  caller-supplied.
- **Tokens encrypted at rest (S4)** — the access + refresh tokens are stored as
  the `v1:`-prefixed encrypted envelope (decryptable only server-side), never as
  the raw JWT.
- **No secret in any response (S4)** — the authorize response body and the
  callback redirect leak NONE of `clientSecret`, `accessToken`, `refreshToken`.
  The only secret-shaped value any response carries is the PUBLIC `client_id` and
  the `code_challenge` inside the authorization URL — never a credential or a
  token.

### Vision alignment (VISION.md)

A self-hosted, configuration-driven platform must let an operator connect an
external OAuth2 provider (Google, Slack, …) to their app **from the dashboard**,
the same way Zapier/Make let you connect an account in two clicks — without
hand-crafting an OAuth flow, copying tokens into a database, or shelling into the
server. The connect/reconnect/disconnect actions are the operator's
self-service integration control: authorize once, Sovrium stores the encrypted
tokens and refreshes them, and disconnect cleanly revokes when the integration is
retired.

---

## US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS: Connect / reconnect / disconnect an oauth2 connection

> **RBAC** — set by ADR-012: the admin **tier** (admin / operator / a custom top role) may authorize and disconnect; `member` + unauthenticated callers
> get an anti-enumeration 404. The flow is admin-tier because `scope: app`
> connections are a single shared integration.

**As a** Sovrium operator, **I want to** connect an oauth2 integration (e.g.
Google Drive) to my app by clicking **Connecter** and completing the provider's
consent screen **so that** Sovrium can call the provider on my app's behalf in
automations — without me hand-crafting an OAuth flow or pasting tokens into a
database.

**As a** Sovrium operator, **I want to** reconnect (re-authorize) a connection
whose token has expired **so that** automations that depend on it resume working,
with a fresh refresh token (the consent screen is forced via `prompt=consent`).

**As a** Sovrium operator, **I want to** disconnect an integration I no longer use
**so that** its stored tokens are revoked and deleted and the connection returns
to the unconnected state — leaving no stale credentials behind.

**As a** Sovrium auditor, **I want to** confirm that the connect flow never
returns secret material in any response and stores tokens encrypted at rest **so
that** my SOC2 / GDPR documentation reflects that the operator console never
exposes credentials and that disconnect hard-deletes the token rows.

### API Contract

| Endpoint                                | Method | Auth       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------- | ------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/connections/:id/authorize`  | POST   | admin tier | Returns 200 JSON `{ authorizationUrl }` (NOT a 302). The URL carries `client_id`, `scope`, `redirect_uri` (the name-keyed callback), a generated CSRF `state`, PKCE `code_challenge` + `code_challenge_method=S256`, and the connection's `extraAuthParams`. `state` + `code_verifier` persisted server-side keyed to the operator. A 4xx if `:id` is not an oauth2 connection (no authorize action for apiKey/basic/bearer). Anti-enum 404 for any non-admin tier. Emits `connection.authorized` on a completed round-trip. |
| `/api/admin/connections/:name/callback` | GET    | admin tier | Validates `state` against the stored operator-keyed entry — **400** on mismatch/unknown/expired (CSRF/replay, BEFORE any token request). Exchanges `code` + stored PKCE verifier for tokens at `tokenUrl`, ENCRYPTS + persists them (keyed by `connectionId` + `userId`), then **302-redirects to `/_admin/connections`**. Name-keyed so the registered redirect_uri is stable across restarts. Anti-enum 404 for any non-admin tier.                                                                                        |
| `/api/admin/connections/:id/disconnect` | POST   | admin tier | Best-effort revokes at the provider, then deletes the stored `system.connection_tokens` row(s); the connection returns to `tokenCount === 0`. Returns 200 JSON `{ success: true }`. Anti-enum 404 for any non-admin tier. Emits `connection.disconnected`.                                                                                                                                                                                                                                                                   |

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                                                                                                             | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ADMIN-CONN-ACTIONS-001        | `authorize` on an oauth2 connection returns 200 JSON `{ authorizationUrl }` whose URL contains `client_id`, a non-empty `scope`, a `redirect_uri`, a generated CSRF `state`, and PKCE `code_challenge` + `code_challenge_method=S256`                                                                                                                                                 | ✅     |
| APP-ADMIN-CONN-ACTIONS-002        | `authorize` on a non-oauth2 (apiKey) connection returns a 4xx error. apiKey/basic/bearer connections have no authorize action; the endpoint distinguishes the type rather than 200-ing with a bogus URL                                                                                                                                                                               | ✅     |
| APP-ADMIN-CONN-ACTIONS-003        | `callback` with a mismatched/unknown `state` returns 400 (CSRF/replay protection): the token exchange is refused before any provider `/token` request                                                                                                                                                                                                                                 | ✅     |
| APP-ADMIN-CONN-ACTIONS-004        | Full round-trip `authorize` → consent → `callback` persists exactly ONE token row for the operator (ENCRYPTED at rest: `accessToken` starts with `v1:`, round-trips through `decryptToken` to a JWT), records ONE provider `/token` POST with `grant_type=authorization_code` + `code` + PKCE verifier, and 302-redirects to `/_admin/connections`; the callback body leaks no secret | ✅     |
| APP-ADMIN-CONN-ACTIONS-005        | `disconnect` on a connected connection returns 200 JSON `{ success: true }` and deletes the token row(s), so a subsequent `GET /api/admin/connections` shows the connection's `tokenCount` back to `0`                                                                                                                                                                                | ✅     |
| APP-ADMIN-CONN-ACTIONS-006        | Unauthenticated and `member`-role callers receive 404 (not 401/403) on both `authorize` AND `disconnect` per anti-enumeration, proving the tier-aware admin guard (admits a custom top role, rejects member), not a literal `role === 'admin'`                                                                                                                                        | ✅     |
| APP-ADMIN-CONN-ACTIONS-007        | The `authorize` response body and the `callback` redirect body never serialize secret material: neither contains `clientSecret`/`accessToken`/`refreshToken` nor the seeded secret (S4)                                                                                                                                                                                               | ✅     |
| APP-ADMIN-CONN-ACTIONS-008        | `authorize` resolves `$env.VAR` connection props before constructing the provider URL: the `authorizationUrl` carries the RESOLVED `client_id` + `redirect_uri`, never the literal `$env.…` placeholder                                                                                                                                                                               | ✅     |
| APP-ADMIN-CONN-ACTIONS-009        | `authorize` accepts the page to come back to as `?returnTo=`, carries it through the OAuth state, and the callback 302s there once the token is stored; a `returnTo` that is not a same-origin path (an absolute URL, a protocol-relative `//host`) is ignored and the callback lands on `/_admin/connections`                                                                        | ✅     |
| APP-ADMIN-CONN-ACTIONS-010        | `authorize` on an oauth2 connection using the `clientCredentials` grant answers 400 with a message naming the grant, which has no consent step, never a 500; no token is requested or stored                                                                                                                                                                                          | ✅     |
| APP-ADMIN-CONN-ACTIONS-011        | `authorize` on an authorization-code connection whose configuration names no `authorizationUrl` (and no provider that supplies one) answers a 4xx naming the missing `authorizationUrl`, never a 500                                                                                                                                                                                  | ✅     |
| APP-ADMIN-CONN-ACTIONS-REGRESSION | Operator connects an oauth2 connection end-to-end (authorize with PKCE S256 + state → consent → callback persists ONE encrypted token + 302 to `/_admin/connections`), confirms `tokenCount === 1`, then disconnects and confirms `tokenCount === 0`                                                                                                                                  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                         | Spec file                                             |
| --------------------------------------------------------------------- | ----------------------------------------------------- |
| APP-ADMIN-CONN-ACTIONS-001 .. APP-ADMIN-CONN-ACTIONS-011 + REGRESSION | `specs/admin/connections/connections-actions.spec.ts` |

### Implementation References

- **User-scope OAuth flow**: `src/presentation/api/connections/routes.ts` — `GET /api/connections/:name/{authorize,callback,status}` + `DELETE …/disconnect` for `scope: user` connections. The admin flow shares the SAME OAuth state-machine but (a) keys authorize/disconnect by uuid, (b) returns 200 JSON `{ authorizationUrl }` from authorize instead of a 302, (c) 302s the callback to `/_admin/connections`, and (d) gates on `requireAdminTier`.
- **OAuth state store (state + PKCE verifier persistence)**: `src/application/ports/services/oauth-state-store.ts` (`store` / `consume`) + `src/infrastructure/connections/oauth-state-store-live.ts`.
- **OAuth2 props parsing + reserved-param handling**: `src/presentation/api/connections/oauth2-props.ts` + `oauth2-reserved-params.ts`.
- **Token repository (persist + delete)**: `src/infrastructure/database/repositories/connections/connection-token-repository-live.ts`.
- **Connection repository (resolve by id / name)**: `src/infrastructure/database/repositories/connections/connection-repository-live.ts`.
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`connection.authorized`, `connection.disconnected`, both `resource.type === 'connection'`).
- **Route handlers**: `src/presentation/api/admin/connections-routes.ts`, gated in `src/presentation/api/compose-api-routes.ts`.
- **E2E Spec**: `specs/admin/connections/connections-actions.spec.ts`

---

## Manual real-Google verification (beyond the in-process mock)

The E2E specs drive the full round-trip against the in-process OAuth mock
(`specs/fixtures/mock-server.ts`), which proves the state-machine, encryption,
and redirect wiring without a real provider. To verify against **real Google**,
boot any app that declares a `google` connection:
a `scope: 'app'` oauth2 connection whose redirect_uri points at the name-keyed
admin callback (`/api/admin/connections/google/callback`). Steps:

1. **Create an OAuth client** in the Google Cloud console (application type "Web
   application").
2. **Register the redirect URI** — add `http://localhost:3000/api/admin/connections/google/callback`
   (the value of `GOOGLE_OAUTH_REDIRECT_URI`, on the app's own port) as an
   authorized redirect URI on that client. It must match EXACTLY (scheme, host,
   port, path).
3. **Put the real credentials** in the app's environment:
   `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, and confirm
   `GOOGLE_OAUTH_REDIRECT_URI`.
4. **Start the app** and sign in as the bootstrapped admin
   (`AUTH_ADMIN_EMAIL` / `AUTH_ADMIN_PASSWORD`).
5. **Click Connecter** on the Google connection in the Connexions directory,
   complete the Google consent screen, and confirm you land back on
   `/_admin/connections` with the connection now `active` (a token persisted).
6. **Click Déconnecter** and confirm the connection returns to the unconnected
   state (`tokenCount` 0).

With dummy values the connection still LOADS and the Connecter action builds a valid Google authorization URL even without real
credentials — Google itself only rejects a dummy client once you reach its
consent screen.

---

## Out of scope

- **The read viewer** (`GET /api/admin/connections` + `/:id`) — owned by
  `US-ADMIN-CONNECTIONS-CONNECTIONS` (`connections.md`). This story reads its `tokenCount` to verify disconnect.
- **Token refresh** — the automatic refresh of an expiring token (the
  `refresh_token` grant) is the connection runtime's job, not an admin action. Reconnect here means a fresh full authorize (forced consent), not
  a silent refresh.
- **Per-user (`scope: user`) authorize** — served by the `/api/connections/:name/{authorize,callback,disconnect}` flow. This story is the
  admin-tier (`scope: app`) variant only.
- **Exposing token secrets** — `clientSecret`, `accessToken`, `refreshToken` are NEVER returned (S4).

---

## Implementation Notes

- **One OAuth state-machine, not two**: authorize generates and `store`s the state and verifier, callback `consume`s and validates it, and the token exchange and encryption go through the SAME seams as the user-scope flow (S4, one choke point).
- **authorize returns DATA, not a redirect**: the console island calls authorize via `fetch`, which cannot follow a cross-origin OAuth redirect, so the handler returns `{ authorizationUrl }` as JSON and the island opens it.
- **Name-keyed callback is deliberate**: the redirect_uri is registered on the provider's OAuth client and must survive restarts; the runtime uuid is regenerated each boot, so the callback keys on the config-stable connection NAME.
- **Anti-enumeration 404 (S1)**: all three endpoints sit behind the `/api/admin/connections/*` `requireAdminTier` gate. It is **tier-aware** — it admits a custom top role and rejects `member`. A non-oauth2 `:id` on authorize is a 4xx (wrong connection type), distinct from the anti-enum 404 (wrong tier / unknown id).
- **Tokens encrypted at rest (S4)**: the access + refresh tokens are stored as the `v1:` envelope. Disconnect deletes the token row(s); revocation at the provider is best-effort, and a failed revoke does NOT block the local delete.
- **ONE audit emit per action**: a completed authorize round-trip emits `connection.authorized` once; disconnect emits `connection.disconnected` once. Both key on `resource.type === 'connection'`, so `/api/admin/audit-log?resourceType=connection` returns every connection-domain action with one filter.
- **Both engines**: `connections` + `connection_tokens` exist in both dialects; the encryption and the token exchange are dialect-agnostic.

---

## Resolved decisions

| #   | Decision                                                                                                                             | Source                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| A1  | RBAC: the admin TIER (admin / operator / a custom top role) may authorize + disconnect; `member` + unauthenticated → 404 (anti-enum) | ADR-012                                                               |
| A2  | authorize returns 200 JSON `{ authorizationUrl }`, NOT a 302 — the console island opens the URL                                      | A cross-origin OAuth redirect can't be followed by `fetch`            |
| A3  | callback is NAME-keyed; authorize + disconnect are ID-keyed                                                                          | The redirect_uri must be config-stable; operator routes know the uuid |
| A4  | callback 302-redirects to `/_admin/connections` on success                                                                           | The operator lands back on the console                                |
| A5  | A non-oauth2 `:id` on authorize is a 4xx (wrong type), distinct from the anti-enum 404 (wrong tier / unknown id)                     | apiKey/basic/bearer have no authorize action                          |
| A6  | CSRF `state` + PKCE S256 are mandatory; a mismatched/unknown state is 400 before any token request                                   | S1 / OAuth2 BCP                                                       |
| A7  | Tokens stored encrypted at rest (`v1:` envelope); NO response ever returns `clientSecret`/`accessToken`/`refreshToken`               | S4                                                                    |
| A8  | disconnect best-effort revokes then HARD-deletes the token row(s); a failed revoke does not block the delete                         | S5 — erasure is a hard delete                                         |
| A10 | Emit `connection.authorized` / `connection.disconnected` (resource.type `connection`), one per action                                | Uniform with `connection.{list,detail}.queried`                       |
