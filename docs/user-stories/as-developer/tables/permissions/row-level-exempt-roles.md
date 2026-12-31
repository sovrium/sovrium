# Row-Level Permissions — Roles a Rule Does Not Narrow

> **Feature Area**: Tables — Permissions (server-side row-level enforcement)
> **Schema**: `src/domain/models/app/tables/row-level-permissions.ts` (`rowLevelPermissions.<operation>.exemptRoles`)
> **E2E Specs**: `specs/tables/permissions/row-level-exempt-roles.spec.ts`
> **Decision**: DEC-1396
> **Status**: `[x]` Complete

---

## Overview

A blog keeps its posts in one table that the public site reads. Visitors and members must read the published posts only, while the editors who write them read and change the drafts too. A row-level rule narrows every role short of an administrator; `exemptRoles` names the roles one operation's rule does not narrow.

---

## US-TABLES-PERMISSIONS-ROW-LEVEL-EXEMPT-ROLES: Roles a Row Rule Does Not Narrow

**As a** developer,
**I want to** name, on a row-level rule, the roles it does not narrow,
**so that** my editors read and change the drafts while visitors and other members read the published items only.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: editor
      level: 50
tables:
  - name: posts
    fields:
      - name: title
        type: single-line-text
      - name: status
        type: single-select
        options: [Draft, Published]
    permissions:
      read: all
      update: [editor]
    rowLevelPermissions:
      read:
        when: { field: status, operator: eq, value: Published }
        exemptRoles: [editor]
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                            | Status |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-001 | An exempt editor lists and opens the drafts, while a member and a signed-out visitor list the published posts only and are answered 404 for a draft                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-002 | The exemption holds on the other doors the rule holds on: a count, the CSV export and a page's data source give the editor the drafts and the member none                                            | ✅     |
| APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-003 | An editor turned member reads no draft from her next request, with no new sign-in, and an account whose role is missing or no longer declared is narrowed like any member                            | ✅     |
| APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-004 | An exemption on the write rule lets an editor change a post another member owns while that member changes only her own, and an exempt role the table does not grant an operation is still refused it | ✅     |
| APP-TABLES-ROW-LEVEL-EXEMPT-ROLES-005 | An empty list, an undeclared role, `all` or `authenticated` in `exemptRoles` refuse to start and name it, while a list of declared roles starts                                                      | ✅     |

### The rules

- **The shape**: each operation of `rowLevelPermissions` (`read`, `write`, `create`, `delete`) takes an optional `exemptRoles`, the roles that operation's `when` does not narrow.
- **The table's permission still decides** whether a role may do the operation at all. An exemption lifts the row condition, nothing more.
- **A signed-out visitor is never exempt**: she holds no role, and `all` and `authenticated` are refused in the list. An account whose role is missing, or names a role the app no longer declares, is not exempt.
- **Every door reads the same rule**: the records list and a single record, a count or figure, the CSV export, a page's data source, the MCP tools, the realtime channel, search and the AI chat. A row the rule hides from a reader stays answered as a missing one (404).
- **A role change takes effect on the next request**.
- **Refused at validation**: an empty list, a role the app does not declare, `all`, `authenticated`. An admin-tier role in the list changes nothing: such a role bypasses every row rule already.
- **Naming the role new accounts receive** (`defaultRole`) exempts every account that signs up; the manual warns of it (DEC-1412). A hot reload under `--watch` keeps the exemptions (`CLI-START-WATCH-DEV-020`).

### Implementation References

- **The shared guard**: `src/presentation/api/tables/row-level-guard.ts`, which every door in `specs/tables/permissions/row-level-doors.ts` reaches
- **The admin tier**: `row-level-top-role-bypass.md` (`isAdminEquivalent`)

---

## Coverage Summary

| User Story                                   | Title                            | Spec Count | Status   |
| -------------------------------------------- | -------------------------------- | ---------- | -------- |
| US-TABLES-PERMISSIONS-ROW-LEVEL-EXEMPT-ROLES | Roles a Row Rule Does Not Narrow | 5          | Complete |
| **Total**                                    |                                  | **5**      |          |
