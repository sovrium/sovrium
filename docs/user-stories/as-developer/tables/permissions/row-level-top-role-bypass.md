# Row-Level Permissions — Top Custom Role Bypass

> **Feature Area**: Tables — Permissions (server-side row-level enforcement)
> **Schema**: `src/domain/models/app/auth/roles/index.ts` (`isAdminEquivalent`, `resolveAdminRole`) — **no new AppSchema**; the behavior lives in `src/presentation/api/tables/row-level-guard.ts`
> **E2E Specs**: `specs/tables/permissions/row-level-top-role-bypass.spec.ts`

---

## Overview

An app that declares custom roles has a **resolved top role** — the
strictly-highest `level` custom role (`resolveAdminRole`). That role is
**admin-equivalent** (`isAdminEquivalent`) and must bypass row-level scoping
exactly like the built-in `admin`, reading every row regardless of the
`rowLevelPermissions.<op>.when` predicate. This is the zero-config operator
tier: a client portal whose top role is `engineer` (level 80) expects that
engineer to see every client's records without a `user_access` assignment.

The records API, the MCP path and the session-establish path all ask the same
predicate, `isAdminEquivalent(role, app)`, so the operator tier reads the same
rows through each of them.

See DEC-042.

---

## US-TABLES-PERMISSIONS-ROW-LEVEL-TOP-ROLE-BYPASS: The resolved top custom role bypasses row-level scoping

**As a** developer building a custom-role app,
**I want to** have the app's resolved top custom role bypass row-level predicates
like the built-in `admin`,
**so that** my operator tier (e.g. an `engineer`) reads every record without a
per-tenant `user_access` assignment — while every non-top role stays scoped.

### Behavior

- The records-API row-level guard decides `isUnrestricted` via
  `isAdminEquivalent(userRole, app)` — the resolved top custom role (and the
  built-in `admin`) bypasses; every other role, including mid-level custom roles,
  keeps its row-level restrictions.
- This threads the active `app` (or the resolved admin-role name) into
  `buildRowLevelGuardContext` — **no AppSchema change** — which keeps
  the records API in parity with the MCP and session-establish paths.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                              | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ROW-LEVEL-TOP-ROLE-001 | The app's resolved TOP custom role bypasses row-level predicates (reads all rows), no user_access                                      | ✅     |
| APP-TABLES-ROW-LEVEL-TOP-ROLE-002 | A custom role that is NOT the resolved top role stays row-level scoped                                                                 | ✅     |
| APP-TABLES-ROW-LEVEL-TOP-ROLE-003 | A lone custom role below the admin level is not admin-equivalent: row and field rules apply to it and the operator console answers 404 | ✅     |

### A custom role stands in for the admin only at the admin's level (`-003`)

The rule (DEC-208): the highest-level custom role is admin-equivalent only when its level is at least the built-in `admin`'s (80). Below it, a custom role is exactly as restricted as its grants say, and the built-in `admin` stays the app's admin-equivalent role. An operator tier meant to be unrestricted declares level 80 or above, as `engineer` does in `-001`.

### Implementation References

- **Guard**: `src/presentation/api/tables/row-level-guard.ts` (`buildRowLevelGuardContext`)
- **Existing helper**: `src/domain/models/app/auth/roles/index.ts` (`isAdminEquivalent`, `resolveAdminRole`)
- **Parity references**: `src/presentation/api/mcp/tool-call.ts`, `src/infrastructure/server/server.ts`
- **E2E Spec**: `specs/tables/permissions/row-level-top-role-bypass.spec.ts`
- **Decision**: DEC-042 in `docs/user-stories/decisions.md`

---

## Regression Tests

| Spec ID                                      | Workflow                                                                               | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------- | ------ |
| `APP-TABLES-ROW-LEVEL-TOP-ROLE-REGRESSION`   | Top role bypasses while non-top custom roles stay scoped                               | `[ ]`  |
| `APP-TABLES-ROW-LEVEL-TOP-ROLE-REGRESSION-2` | An editor in a knowledge base reads the published documents and nothing an admin keeps | `[ ]`  |
