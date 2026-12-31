# Active Scope Session API

> **Feature Area**: Authentication — Cookie-based active-assignment session API
> **Schema**: cookie + session API (no new domain schema; uses existing `auth.scopeTables`)
> **API Schema**: `src/domain/models/api/admin/active-scope.ts`
> **API Routes**: `POST /api/session/active-scope/:tableSlug`, `GET /api/session/active-scope/:tableSlug`, `DELETE /api/session/active-scope/:tableSlug`
> **E2E Specs**: `specs/authentication/active-scope-session.spec.ts`

---

## Overview

When a user has multiple `user_access` rows for the same `table_slug` (e.g., a fractional CFO with three client engagements), the **active scope session API** lets them pick which scope record is currently active. The selection persists in a cookie and is resolved by `$currentUser.activeAssignment` inside `dataSource.filter`. It is not resolved in row-level permission predicates: `sovrium validate` and the boot refuse a row rule that names it, in either form (row rules scope with `$currentUser.assignments.<table>`).

The API is purely a **session/auth concern** — there is no special page primitive. The picker page is a normal Sovrium page filtered by `$currentUser.assignments.<table>` (see [post-login-landing.md](post-login-landing.md) AC-003). The active-scope cookie is set by the API, not by a page.

**Critical security property**: every transition is server-validated. The user cannot tamper with the cookie to access a record outside their `user_access` rows. Malformed or out-of-scope values are rejected; resolver falls back to the first accessible record.

Cookie name convention: `sovrium_active_assignment_<tableSlug>` (one cookie per scope table). API base path: `/api/session/active-scope/:tableSlug`.

---

## US-AUTH-ACTIVE-SCOPE-SESSION: Active Scope Session API

**As a** developer,
**I want to** the engine to expose a server-validated session API for choosing which scope record is currently active,
**so that** users with multiple `user_access` rows can switch context without logging out, all `$currentUser.activeAssignment`-bound views automatically refresh, and tampered cookies cannot leak data.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: customer-admin
  scopeTables: [clients]
  landingPath: /portal
  # No additional schema needed — the active-scope endpoints are auto-mounted
  # under /api/session/active-scope/:tableSlug for every entry in scopeTables.
```

### API Endpoints (auto-mounted)

| Method   | Path                                   | Behavior                                                                            |
| -------- | -------------------------------------- | ----------------------------------------------------------------------------------- |
| `POST`   | `/api/session/active-scope/:tableSlug` | Body `{ recordId }` — set cookie if `recordId` is in user's `user_access`; 404 else |
| `GET`    | `/api/session/active-scope/:tableSlug` | Returns `{ tableSlug, recordId }` from current cookie, or `null` if unset           |
| `DELETE` | `/api/session/active-scope/:tableSlug` | Clears the cookie (returns 204)                                                     |

The `:tableSlug` segment must match an entry in `auth.scopeTables`. Requests for unknown slugs return 404.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                     | Status |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-ACTIVE-SCOPE-001        | `POST` sets `sovrium_active_assignment_<tableSlug>` cookie when `recordId` is in user's `user_access` rows                    | ✅     |
| APP-AUTH-ACTIVE-SCOPE-002        | Server rejects `POST` with `recordId` outside the user's `user_access` rows (returns 404, S1 anti-enumeration); no cookie set | ✅     |
| APP-AUTH-ACTIVE-SCOPE-003        | `GET` returns the current `{ tableSlug, recordId }` from the cookie (or `null`)                                               | ✅     |
| APP-AUTH-ACTIVE-SCOPE-004        | `DELETE` clears the cookie and returns 204                                                                                    | ✅     |
| APP-AUTH-ACTIVE-SCOPE-005        | `$currentUser.activeAssignment` reflects the cookie value in `dataSource.filter` predicates at request time                   | ✅     |
| APP-AUTH-ACTIVE-SCOPE-006        | Malformed or tampered cookie is rejected; resolver falls back to the first accessible record in user's `user_access`          | ✅     |
| APP-AUTH-ACTIVE-SCOPE-007        | On a public origin the active-scope cookie carries `Secure`, exactly like the session cookie, whatever `NODE_ENV` says        | ✅     |
| APP-AUTH-ACTIVE-SCOPE-REGRESSION | User can complete full active-scope session API workflow                                                                      | ✅     |

### Security Model

1. **Cookie attributes**: `httpOnly`, `sameSite=lax`, `secure` in production. Not readable by client JavaScript.
2. **Server validates every set**: `POST` verifies `recordId` ∈ user's `user_access[table_slug=<slug>].record_ids`. Out-of-scope writes return 404 with no state change.
3. **Server validates every read**: when resolving `$currentUser.activeAssignment`, the engine re-checks the cookie value against `user_access` rows. Tampered or stale cookies (e.g., access revoked since last set) are discarded; resolver falls back to first accessible record.
4. **Per-table cookies**: the cookie name carries the `tableSlug` so users with active scopes across multiple tables (e.g., a fractional CFO with one active client AND one active project) keep them independent.

### Competitive Precedent

- **No surveyed platform** (Noloco, Stacker, Softr, Airtable Interfaces, Glide, Retool Embedded, Memberstack) supports an in-app active-scope switcher across multi-record assignments. Glide supports multiple workspaces but no in-app switching; Retool requires JWT re-issuance; Memberstack has no row-level data model at all.
- **Sovrium leads** here. The combination of `user_access` junction + cookie-based active-scope + `$currentUser.activeAssignment` resolver is unique in the surveyed set.

### Implementation References

- **Cookie**: `sovrium_active_assignment_<tableSlug>` — set by `POST /api/session/active-scope/:tableSlug`
- **Resolver integration**: `$currentUser.activeAssignment` (see `src/domain/models/app/pages/components/data-source.ts`) reads the cookie at request time
- **Validation source**: `user_access` rows + `auth.scopeTables` allowlist
- **Picker page**: composes existing primitives — see [post-login-landing.md](post-login-landing.md) AC-003 for the picker pattern (no schema change required)
- **Sidebar integration**: scoped sidebar ([../pages/access/scoped-sidebar.md](../pages/access/scoped-sidebar.md)) re-renders when the active-scope cookie changes
