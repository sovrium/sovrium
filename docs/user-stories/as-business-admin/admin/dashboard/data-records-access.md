# US-ADMIN-DASHBOARD-DATA-RECORDS-ACCESS: What each role may do with one record

> **Feature Area**: Native Admin Dashboard — the record drawer of `/_admin/records/<table>`
> **Schemas**:
>
> - API — `src/domain/models/api/admin/tables/record-access.ts` (`recordAccessResponseSchema`)
> - Config reference — `src/admin/config/pages/data/tables.ts` (`recordDrawer`, its Permissions tab)
>
> **API Routes**: `GET /api/admin/tables/:table/records/:recordId/access` (admin-only, read-only)
> **E2E Specs**: `specs/admin/dashboard/data-records-access.spec.ts`
> **Status**: `[x]` Complete

## Overview

An operator opening a record cannot tell who may read or change it without
reading the configuration: table grants, field rules and row-level rules
combine, and on a scope table the people granted the record add their own
grants. The Access tab answers who holds a grant on a scope-table record
(`US-ADMIN-DASHBOARD-DATA-USERS-ACCESS`); this story answers what each role,
and each person granted the record, may do with it.

## US-ADMIN-DASHBOARD-DATA-RECORDS-ACCESS: Read a record's permissions

**As a** business admin operating a Sovrium instance,
**I want to** read, for one record, whether each role reads, changes and deletes it and which of its fields that role reads and writes,
**so that** I can answer "can this person see this row, and which fields?" without reading the configuration by hand.

### Behaviour

**One row per role.** The read answers a row for every role the app declares,
the built-in three and every `auth.roles` entry, highest first. Each row says
`yes`, `no` or `depends` for reading, changing and deleting the record, and
lists the fields that role reads and may set on it, in declaration order.

**`depends` is the only uncertain answer, and it says why.** A row-level rule
that compares the record with the reader (`$currentUser.id`, an assignment)
cannot be answered for a role, so the verdict is `depends` and the row carries
the rule in words. A rule that compares the record with a fixed value is
evaluated against the record and answers `yes` or `no`.

**People granted the record.** On a scope table, the read also answers one row
per person granted the record, evaluated as that person: the same verdicts and
field lists, with her name, address and the grant's role. On any other table
that list is empty.

**It never shows a value.** The answer names roles, fields and people, never a
field's content, and it changes nothing. The drawer shows it in a
**Permissions** tab, offered on every table's records and addressed
`?record=<id>&tab=permissions`, with no control in it.

**Administrators only.** Anyone else, the console's read-only tier included,
receives 404, as do a missing record and a missing table.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                     | Status |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-001        | On an expense claims desk, the permissions read of one claim answers admin, member and viewer in that order: the admin reads, changes and deletes it and reads the reviewer's notes; a member reads it without the notes and changes it only when she filed it, the rule given in words; a viewer reads it and changes nothing; no grant rows on a table that is not a scope table, and no field value anywhere in the answer | ✅     |
| ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-002        | A member asking for a claim's permissions receives 404, and so does an administrator asking for a claim or a table that does not exist, while the administrator reads the real claim's permissions                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-003        | The record drawer of a table that is not a scope table opens on a selected Permissions tab whose region lists one row per role under Role, Read, Change, Delete and Fields, the member's row naming the fields she reads and not the notes, and no button, text box, select or checkbox in the region                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-REGRESSION | An operator reads what each role may do with a claim, through the read and in the drawer, and a member cannot read the same answer                                                                                                                                                                                                                                                                                            | ✅     |

### Implementation References

- **API contract**: `src/domain/models/api/admin/tables/record-access.ts`
- **Drawer**: `src/admin/config/pages/data/tables.ts` (`recordDrawer`)
- **E2E Spec**: `specs/admin/dashboard/data-records-access.spec.ts`

## Out of scope

- **Changing a permission from the console.** Permissions are configuration; the console is read-only (ADR-022).
- **Groups as rows of their own.** A group grants what it names to its members; the matrix answers for roles and people.
- **The grant list itself** — `US-ADMIN-DASHBOARD-DATA-USERS-ACCESS`.
