# Comment-Event Read Gate — Top Custom Role Parity

> **Feature Area**: Automations — Comment-trigger `respectReadPermissions` gate
> **Schema**: `src/domain/models/app/auth/roles/index.ts` (`isAdminEquivalent`, `resolveAdminRole`) — the behavior lives in `src/application/use-cases/automations/trigger-comment-event.ts` (`passesReadPermissionGate`)
> **E2E Specs**: `specs/automations/triggers/comment-event-top-role-read-gate.spec.ts`

---

## Overview

A comment trigger with `respectReadPermissions: true` must fire only when the
comment author can read the record they commented on — the privacy contract that
an automation never reveals a record's existence to a user who could not have seen
it. But an app's **resolved top custom role** is admin-equivalent
(`isAdminEquivalent`) and reads every record, so its comment automations must
always fire.

The gate asks the same predicate as the records API, the MCP path and the session-establish path:
`isAdminEquivalent(role, app)`. See DEC-042 and DEC-044.

---

## US-AUTOMATIONS-TRIGGERS-COMMENT-EVENT-TOP-ROLE-READ-GATE: The comment-event read gate treats the resolved top custom role as unrestricted

**As a** developer building a custom-role app with `respectReadPermissions` comment triggers,
**I want to** have the comment-event read gate treat the resolved top custom role as
unrestricted (like the built-in `admin`),
**so that** my operator tier's (e.g. an `engineer`'s) comment automations fire on
every record, while every non-top role stays correctly gated.

### Behavior

- `passesReadPermissionGate` must decide the unrestricted bypass via
  `isAdminEquivalent(userRole, app)` — the resolved top custom role (and the
  built-in `admin`) bypass the read gate; every other role, including mid-level
  custom roles, stays subject to the `read.when` predicate.
- Every comment route applies the record's row-level read rule before anything
  is written (DEC-224 family), so a non-top role with no assignment cannot
  comment on a record hidden from it at all: the POST answers `404`, as for a
  record that does not exist, and no trigger runs. The trigger's own gate is
  reached by the comments that ARE written — the resolved top role's, and those
  of a role whose rule admits the record.
- The active `app` (or the resolved-admin-role name) is threaded into the gate, which keeps the comment-event gate in parity with the records-API, MCP, and session-establish paths.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                       | Status |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-COMMENT-TOP-ROLE-001 | A `respectReadPermissions` comment automation FIRES for the resolved TOP custom role with no assignment                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-TOP-ROLE-002 | A custom role that is NOT the resolved top role gets no bypass: unassigned, its comment on a record hidden from it answers 404 and the automation does not fire | ✅     |

### Implementation References

- **Gate**: `src/application/use-cases/automations/trigger-comment-event.ts` (`passesReadPermissionGate`, which uses `isAdminEquivalent(userRole, app)` for both the early return and the projection's `isUnrestricted`)
- **Role helpers**: `src/domain/models/app/auth/roles/index.ts` (`isAdminEquivalent`, `resolveAdminRole`)
- **Parity references**: `src/presentation/api/tables/row-level-guard.ts` (DEC-042), `src/presentation/api/mcp/tool-call.ts`, `src/infrastructure/server/server.ts`
- **E2E Spec**: `specs/automations/triggers/comment-event-top-role-read-gate.spec.ts`
- **Decision**: DEC-044 in `docs/user-stories/decisions.md`

---

## Regression Tests

| Spec ID                                              | Workflow                                                                | Status |
| ---------------------------------------------------- | ----------------------------------------------------------------------- | ------ |
| `APP-AUTOMATION-TRIGGER-COMMENT-TOP-ROLE-REGRESSION` | Top role bypasses the comment-event read gate; non-top roles stay gated | `[ ]`  |
