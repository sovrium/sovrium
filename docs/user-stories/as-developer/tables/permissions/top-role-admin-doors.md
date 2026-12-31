# Permissions — The App's Top Role at Every Admin Door

> **Feature Area**: Tables — Permissions (admin-equivalence across data and admin doors)
> **Schema**: `src/domain/models/app/auth/roles/index.ts` (`isAdminEquivalent`, `resolveAdminRole`) — **no new AppSchema**
> **E2E Specs**: `specs/tables/permissions/top-role-admin-doors.spec.ts`

---

## Overview

An app's resolved top role (`resolveAdminRole` — the highest custom role at level 80 or above)
and the built-in `admin` are both admin-equivalent (`isAdminEquivalent`). The row-level bypass
follows from it (see `row-level-top-role-bypass.md`); this story covers every other data and
admin door.

---

## US-TABLES-PERMISSIONS-TOP-ROLE-ADMIN-DOORS: The app's top role opens every admin door

**As a** developer building a custom-role app,
**I want to** give the app's top role what the built-in `admin` gets at every data and admin door,
**so that** my highest operator role is never refused a door a literal `admin` would open — while
every other role keeps exactly the restrictions its grants declare.

### Behavior

- The rule (DEC-256 point 75): the built-in `admin` and the app's top role (`resolveAdminRole`)
  are always admin-equivalent — `isAdminEquivalent(role, app)`. Every door that admits `admin`
  admits the top role: the table-permission admin override, comment
  moderation and pending comments, the `user_access` routes, a connection's user roster, the
  knowledge rebuild, the MCP internals / audit / config tools (the top role maps onto the MCP
  `admin` tier), the analytics reads, the form-submission body reveal, the `admin-only` default
  (bucket signing), an agent's `trigger` grant, and running a role-less manual or a cron automation.
- Out of scope: the operator-console tier (`/_admin`, `/api/admin/*` reachability, health
  detail), which follows its own dashboard-tier rule (ADR-022).
- No AppSchema change.

### Implementation References

- **Predicate**: `src/domain/models/app/auth/roles/role.ts` (`isAdminEquivalent`, `resolveAdminRole`)
- **Table evaluators**: `src/domain/models/app/auth/permission-evaluator-service.ts` (`TableGateScope` — the app is the scope)
- **Ladder**: `src/domain/models/app/auth/permission-evaluation.ts` (`PermissionCaller.adminEquivalent`)
- **MCP tier**: `src/presentation/api/mcp/auth.ts` (`mapUserRoleToMcpRole`, `isAdminTierCaller`)
- **E2E Spec**: `specs/tables/permissions/top-role-admin-doors.spec.ts`

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                         | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-TOP-ROLE-DOORS-001 | The table-permission admin override admits the top role and still refuses a member                                | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-002 | The top role reads and moderates pending comments; a member cannot moderate                                       | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-003 | The top role lists user_access assignments; a member is refused                                                   | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-004 | The top role reads a connection's user roster; a member is refused                                                | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-005 | The top role rebuilds agent knowledge; a member is refused                                                        | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-006 | Over MCP the top role is offered and may call the internals, audit and config tools; a member is not offered them | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-007 | The top role reads the analytics overview, events and targets; a member is refused                                | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-008 | The top role may reveal a form submission's body when the operator allows it                                      | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-009 | An admin-only default admits the top role and refuses a member                                                    | ✅     |
| APP-TABLES-TOP-ROLE-DOORS-010 | The top role runs a role-less manual automation and a cron automation on demand; a member is refused              | ✅     |

---

## Regression Tests

| Spec ID                                | Workflow                                                    | Status |
| -------------------------------------- | ----------------------------------------------------------- | ------ |
| `APP-TABLES-TOP-ROLE-DOORS-REGRESSION` | The app top role opens every admin door a member is refused | `[ ]`  |
