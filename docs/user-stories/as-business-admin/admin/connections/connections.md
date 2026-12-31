# US-ADMIN-CONNECTIONS-CONNECTIONS: Browse the app's external connections + their token/expiry status

> **Feature Area**: Admin Dashboard API — App Connections
> **Schemas**:
>
> - API connections — `src/domain/models/api/admin/connections/connections.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`connection.list.queried` / `connection.detail.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/connections`
> - `GET /api/admin/connections/:id`
>
> **E2E Specs**: `specs/admin/connections/connections.spec.ts`
> **Status**: `[x]` Complete
> **Powers**: the Connections **Données** tab (`/_admin/data/connections`) — the configured connections and their authorization/expiry health.

---

## Overview

The **App Connections** read endpoint family, answering _"what connections exist and are their tokens healthy"_. An operator opens the page, sees every configured connection with a status badge, clicks one,
and reads which users have authorized it and when each token expires.

### Why this is its own story

The Connections Analytique tab (`calls.ts`) reports per-connection call latency
and outcome counters. It does NOT expose the connection roster or the
token-health picture. Reviewing _which_ connections exist, _how many_ users have
authorized each one, and _when_ those tokens expire — for an at-a-glance
re-authorization triage — is a separate read with its own list + detail shape.
So it earns a dedicated endpoint family rather than bloating the call-history
rollup.

### Data source: the RUNTIME DB rows (`system.connections` + `system.connection_tokens`)

This endpoint reads the **runtime DB rows** in `system.connections` (NOT the
`app.connections` config). Config `app.connections` ARE seeded into
`system.connections` at boot (`seedAllConnectionDefinitionsProgram` in
`src/infrastructure/connections/connection-definition-seeder.ts`), but only `oauth2`
(user-scope) connections generate per-user `system.connection_tokens` rows on
authorization — apiKey/basic/bearer connections generate **zero** token rows.
The columns this family projects:

**`system.connections` → list item:**

| Column       | Item field   | Notes                                                             |
| ------------ | ------------ | ----------------------------------------------------------------- |
| `id`         | `id`         | uuid PK — the detail-route segment                                |
| `name`       | `name`       | The app-config-declared connection identifier                     |
| `provider`   | `provider`   | e.g. `google`, `slack` — drives the dashboard icon hint           |
| `type`       | `type`       | `oauth2` \| `apiKey` \| `basic` \| `bearer`                       |
| (join/count) | `tokenCount` | `COUNT(connection_tokens.id)` — `0` for non-oauth2 / unauthorized |
| (join/min)   | `expiresAt`  | `MIN(connection_tokens.expires_at)` — soonest expiry, nullable    |
| (derived)    | `status`     | see Status derivation                                             |
| `created_at` | `createdAt`  | ISO 8601 (timestamptz on PG, timestamp_ms on SQLite)              |

**`system.connection_tokens` → per-user token row (detail only):**

| Column       | Item field  | Notes                                             |
| ------------ | ----------- | ------------------------------------------------- |
| `user_id`    | `userId`    | The user who authorized — matches `auth.users.id` |
| `expires_at` | `expiresAt` | This user's token expiry, nullable                |
| (derived)    | `status`    | this user's token status                          |

### Status derivation

- **`active`** — a static-secret connection (apiKey/basic/bearer) whose credential resolves, although it holds NO token row; or an oauth2 connection whose token is valid or carries a refresh token, since the app renews it on its own whatever its expiry (`-003`, `-017`).
- **`reconnect-needed`** — an oauth2 token with no refresh token that has expired or expires within the **7-day** window (`CONNECTION_EXPIRING_SOON_WINDOW_MS`).
- **`not-connected`** — an oauth2 connection nobody has authorized (`-009`).
- **`not-configured`** — a static-secret connection whose credential reads an environment variable that is not set on the instance (`-014`).

### ⛔ Security posture (S4) — the response is a HARD ALLOW-LIST

This is secret-bearing data. The response is shaped EXCLUSIVELY via the `admin/connections/connections.ts` schemas — the single choke point — and
**MUST NEVER** serialize secret material: NOT `credentials`, NOT `accessToken`,
NOT `refreshToken`, NOT `tokenType`/`scope`/raw provider payloads. Every entry
schema is `.strict()`, so any extra key (especially a token field) fails
validation rather than leaking silently. `src/domain/models/api/connections/connections.ts` (`connectionUserEntrySchema` / `connectionUsersResponseSchema`) holds the same token-exclusion invariant. The exposed fields are EXACTLY:

- per connection (list + detail): the fields of the API contract below.
- per-user token row (detail only): `userId`, `expiresAt`, `status`.

### No `_admin` envelope

A `system.connections` row has **no public counterpart** (connections are never
publicly listed), so there is nothing to be a superset of (ADR-012 D3 envelope
rationale, same as the bucket-file item + agent-conversation item). Both the
list item and the per-user token row are **flat admin-only projections**.

### Vision alignment (docs/vision/VISION.md)

A self-hosted, configuration-driven platform must let operators answer "which
external services is my app connected to, and are any of their tokens about to
expire?" without shelling into the database or running raw SQL against the token
store. The Connections Analytique tab answers "how is it performing"; this
endpoint answers "show me the roster — find the connection whose token is about
to lapse and re-authorize it before an automation breaks." It is the operator's
hands-on connection-health + compliance surface.

---

## US-ADMIN-CONNECTIONS-CONNECTIONS: Browse the app's external connections + their token/expiry status

> **Three personas** — same endpoint family, three role contexts. RBAC tiers
> set by ADR-012: `admin`, `operator`, and `auditor` may all read; `member` and
> unauthenticated callers get an anti-enumeration 404.

**As a** Sovrium admin, **I want to** browse every external connection my app is
configured with — each with its provider, type, how many users authorized it,
and a health badge — **so that** I can see at
a glance which integrations are healthy and which need re-authorization, without
opening a database client.

**As a** Sovrium operator, **I want to** open a connection and read its per-user
token roster (who authorized it and when each token expires) **so that** I can
investigate why an automation that depends on the connection is failing and tell
the affected user to re-connect.

**As a** Sovrium auditor, **I want to** enumerate the connection roster and
confirm no secret material (`credentials`, `accessToken`, `refreshToken`) is
ever returned by the admin API **so that** my SOC2 / GDPR documentation reflects
that the operator console exposes connection metadata only, never credentials.

### API Contract

| Endpoint                     | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/connections`     | GET    | admin / operator | Returns `ConnectionsListResponse` — `{ connections: ConnectionListItem[] }`. One row per `system.connections` row with `{ id, name, provider, label, type, tokenCount, expiresAt, status, rowAction, createdAt }`. SECRET-FREE (`.strict()` — no `credentials`/`accessToken`/`refreshToken`). Anti-enum 404 for any non-admin tier. `Cache-Control: no-store`. Emits `connection.list.queried` (severity `info`, `resource.type === 'connection'`) once on success. |
| `/api/admin/connections/:id` | GET    | admin / operator | Returns `ConnectionDetailResponse` — `{ connection: ConnectionListItem, tokens: ConnectionUserToken[] }`, each token row carrying secret-free `{ userId, expiresAt, status }`. Anti-enum 404 if the `:id` does not match a `system.connections` row OR any non-admin tier. `Cache-Control: no-store`. Emits `connection.detail.queried` (severity `info`, `resource.type === 'connection'`) once on success.                                                        |

### Where a connection is used, and when it last worked (DEC-780)

A failed run tells the operator that a connection refused; the Connections page answers which automations depend on it and whether it has worked since.
The list item and the detail header carry three facts, all derived from what is recorded — the configuration names each step's connection, and each run
step's start, status and error are stored:

- `usedBy` — the automations whose steps name the connection (an action's `connection` prop), as `{ kind: 'automation', name, label }` sorted by name. - `lastUsedAt` — the start of the most recent run step that called it, `null` before any call.
- `lastError` — that step's error when it failed, else `null`.

A failed run links to its connection by `?focus=<name>` (`-016`).

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Status |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-ADMIN-CONN-001        | `admin` role receives 200 with the canonical list shape (`connections` of `{ id, name, provider, type, tokenCount, expiresAt, status, createdAt }`) parsing cleanly against `connectionsListResponseSchema`                                                                                                                                                                                                                                                                           | ✅     |
| APP-ADMIN-CONN-002        | `operator` role receives 200 with the same canonical list shape (operators can read)                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-ADMIN-CONN-003        | The derived `status` is correct across the seeded cases: an apiKey connection with `tokenCount === 0` is `active`; an oauth2 token with a future expiry is `active`; an oauth2 token carrying a refresh token is `active` whether it expires within 7 days or has already expired, since the app renews it on its own; an oauth2 token with no refresh token expiring within 7 days is `reconnect-needed`                                                                             | ✅     |
| APP-ADMIN-CONN-004        | The list NEVER serializes secret material: the raw response body contains none of `credentials`, `accessToken`/`access_token`, `refreshToken`/`refresh_token` (S4 allow-list, `.strict()` boundary)                                                                                                                                                                                                                                                                                   | ✅     |
| APP-ADMIN-CONN-005        | The detail endpoint returns the connection header plus its per-user token roster (`{ userId, expiresAt, status }` per row, secret-free), and the detail body likewise contains no token/secret material                                                                                                                                                                                                                                                                               | ✅     |
| APP-ADMIN-CONN-006        | An unknown `:id` (no matching `system.connections` row) returns 404 on the detail endpoint (anti-enumeration)                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-ADMIN-CONN-007        | Unauthenticated and `member`-role callers receive 404 (not 401/403) on both the list and detail endpoints per anti-enumeration                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-ADMIN-CONN-008        | The list call emits exactly ONE `connection.list.queried` row and the detail call emits exactly ONE `connection.detail.queried` row (one emit per call), both with `resource.type === 'connection'`                                                                                                                                                                                                                                                                                   | ✅     |
| APP-ADMIN-CONN-009        | An oauth2 connection nobody has authorized reads `status: 'not-connected'` with `rowAction: 'connect'`, never `active`, while a static-secret connection holding no token still reads `active`                                                                                                                                                                                                                                                                                        | ✅     |
| APP-ADMIN-CONN-010        | Every connection carries a `label` naming it in one reading: its `name` and `provider` joined by a middle dot (`pennylane-prod · pennylane`), or the `name` alone when the two are the same word regardless of case (`expired-mock`, never `expired-mock · expired-mock`). It reads the same on the list and on the detail header, identical in every language; `name` and `provider` stay on the row                                                                                 | ✅     |
| APP-ADMIN-CONN-011        | A connection whose configuration declares a `label` is named by that label on the list and on the detail header (`pennylane` declaring `Pennylane` reads `Pennylane`, `google-calendar` declaring `Google` reads `Google`); a connection declaring none keeps its `name` and `provider` joined by `·`, or its `name` alone when the two are the same word; `name` and `provider` stay on the row                                                                                      | ✅     |
| APP-ADMIN-CONN-012        | Every connection lists the automations whose steps call it as `usedBy` (`{ kind: automation, name, label }`, sorted by name; an automation that calls no connection is absent), and the most recent call of it as `lastUsedAt` (that step's start) and `lastError` (that step's error when it failed, else `null`), both `null` before any call: a failed call sets the error to the failed step's own, a later success clears it, and the detail header carries the same three facts | ✅     |
| APP-ADMIN-CONN-013        | A run skipped because a static-secret connection's credential variable is unset gives its reason naming the connection by the label its configuration declares, and by its `name` when it declares none (`Connection "Slack" is not configured: SLACK_BOT_TOKEN is not set`), in the run read and on the run page, never by the identifier in `connection 'slack' …`                                                                                                                  | ✅     |
| APP-ADMIN-CONN-014        | A static-secret connection whose credential reads an environment variable that is not set on the instance reads `status: 'not-configured'` on the list and on the detail header, and "Not configured" on the Connections page, never `active`; one whose variable resolves (from the environment or a declared `default`) still reads `active`                                                                                                                                        | ✅     |
| APP-ADMIN-CONN-015        | An `http` step that authenticates through a connection (`props.connection`) lists its automation in that connection's `usedBy`, as a `connection` step does                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-ADMIN-CONN-016        | From a run that failed on a step calling a connection, the run page's "Open connections" opens the Connections page focused on that connection: its row shows and the other connections' rows do not                                                                                                                                                                                                                                                                                  | ✅     |
| APP-ADMIN-CONN-017        | An oauth2 connection whose token carries a refresh token reads `status: active`, `renewal: automatic` and `rowAction: disconnect` whatever its access token's expiry, which `expiresAt` still reports; its token reads `active` on the detail; and "Connections to reconnect" (`tokensExpired`) does not count it. A token with no refresh token still reads `reconnect-needed`, `renewal: manual`, and is counted                                                                    | ✅     |
| APP-ADMIN-CONN-REGRESSION | Operator browses connections end-to-end: list the roster (with correct status badges), confirm no secrets leak, open a connection's per-user token detail, and find both `connection.*.queried` audit entries                                                                                                                                                                                                                                                                         | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                         | Spec file                                     |
| ----------------------------------------------------- | --------------------------------------------- |
| APP-ADMIN-CONN-001 .. APP-ADMIN-CONN-017 + REGRESSION | `specs/admin/connections/connections.spec.ts` |

### Implementation References

- **API Schema (connections)**: `src/domain/models/api/admin/connections/connections.ts` — the secret-free `.strict()` allow-list.
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`connection.list.queried` / `connection.detail.queried`, both `resource.type === 'connection'`).
- **Repositories**: `src/infrastructure/database/repositories/connections/connection-repository-live.ts` and `connection-token-repository-live.ts`.
- **Drizzle source (read target)**: `src/infrastructure/database/drizzle/schema/connection.ts` (postgres) + `src/infrastructure/database/drizzle/schema-sqlite/connection.ts` (sqlite) — `connections` + `connection_tokens`.
- **Route handlers**: `src/presentation/api/admin/connections-routes.ts`; the gates are in `src/presentation/api/compose-api-routes.ts` and `src/presentation/api/middleware/admin-route-guards.ts` (a `/*` pattern needs at least one more segment, so the bare `/api/admin/connections` path carries its own two mounts).
- **E2E Spec**: `specs/admin/connections/connections.spec.ts`

---

## Out of scope

- **Connecting, reconnecting and disconnecting** — `US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS`.
- **Exposing token secrets** — `credentials`, `accessToken`, `refreshToken` are NEVER projected (S4).
- **Cursor pagination** — an app declares a small, bounded set of connections, so the list is a flat `{ connections }` array.

---

## Implementation Notes

- **One read for the list**: each connection is annotated with its token count and soonest expiry in a single join/sub-select, portable across both dialects. The detail endpoint fetches the one connection via `findById(id)` (undefined ⇒ 404) then its token roster.
- **ISO 8601 normalization**: `expires_at` / `created_at` are `timestamptz` on PG and `timestamp_ms` on SQLite — the use-case normalises both to ISO.
- **Anti-enumeration 404 (S1)**: unauthenticated AND signed-in non-admin-tier (`member`) callers receive 404 — never 401/403 — as does an unknown `:id`.
- **ONE audit emit per call**: the list handler emits `connection.list.queried` once after a successful read; the detail handler emits `connection.detail.queried` once (resource id = the connection id). Both key on `resource.type === 'connection'`, so `/api/admin/audit-log?resourceType=connection` returns every connection-domain action with one filter.

---

## Resolved decisions

| #   | Decision                                                                                          | Source                             |
| --- | ------------------------------------------------------------------------------------------------- | ---------------------------------- |
| C1  | RBAC: admin / operator / auditor may read; `member` + unauthenticated → 404 (anti-enum)           | ADR-012                            |
| C3  | Both emit `resource.type === 'connection'` — uniform connection-domain resource type              | This story                         |
| C4  | The response is a HARD ALLOW-LIST (`.strict()`); NEVER `credentials`/`accessToken`/`refreshToken` | S4                                 |
| C5  | Reads RUNTIME DB rows (`system.connections`), NOT `app.connections` config                        | Config is seeded into them at boot |
| C8  | **No `_admin` envelope** — connections have no public counterpart to be a superset of             | ADR-012 D3                         |
| C9  | No cursor pagination — a small bounded set                                                        | This story                         |
