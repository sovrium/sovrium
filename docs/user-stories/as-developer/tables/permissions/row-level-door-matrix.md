# Row-Level Permissions — The Door Matrix

> **Feature Area**: Tables — Permissions (server-side row-level enforcement)
> **Schema**: `src/domain/models/app/tables/row-level-permissions.ts` (`RowLevelPermissionsSchema`) — **no new AppSchema**; this story pins existing behaviour door by door
> **E2E Specs**: `specs/tables/permissions/row-level-door-matrix.spec.ts`
> **Door registry**: `specs/tables/permissions/row-level-doors.ts` (`ROW_LEVEL_DOORS`, read by the door census gate)
> **Parent story**: [Row-Level Permissions](./row-level-permissions.md), whose "every door" rule this story asks door by door

---

## Overview

A database policy (PostgreSQL's row-level security, for instance) holds on every
query because every query reaches the table through the database. Sovrium
enforces a row rule in the engine, on SQLite and PostgreSQL alike, so the same
guarantee has to be earned door by door: every route that reads, counts,
exports, writes, restores, comments on or acts upon a record has to judge the
rule the records list judges.

The parent story pins that rule case by case (`APP-TABLES-ROW-LEVEL-030` to
`-039`, `-044`): **a row the list hides answers as a missing row to every other
door**. This story asks the same question of **every** door at once, with one
app and a fixed set of rule families:

| Rule family     | Table       | Read rule                                       | The hidden row                     |
| --------------- | ----------- | ----------------------------------------------- | ---------------------------------- |
| Owner-only      | `notes`     | `created_by eq $currentUser.id`                 | created by another member          |
| Role            | `bulletins` | `audience eq $currentUser.role`                 | addressed to another role          |
| Assignment      | `tickets`   | `client_id in $currentUser.assignments.clients` | belongs to a client not assigned   |
| Empty value     | `documents` | `status neq draft`                              | its status is empty                |
| Top-role bypass | all four    | the admin is not scoped                         | the admin reaches every hidden row |

Every table declares a `read` rule only: the doctrine is that the read rule
alone hides the row from the write doors too.

Each door is asked three things: the member's answer for the hidden row is
**identical** (status and body) to its answer for an id no record holds; the
member's own row is served by the same door; and the admin is served the
hidden row. The last two prove the door works, so an identical refusal is a
real one.

The door registry lists every module that imports the shared row-level guard,
with the criterion below that drives it. A
census gate fails when a module that imports the guard is missing from it.

---

## US-TABLES-PERMISSIONS-ROW-LEVEL-DOOR-MATRIX: A row the list hides is a missing row on every door

**As a** developer protecting records with a row rule,
**I want to** count on every door onto a record to answer a row my rule hides exactly as a row that does not exist,
**so that** my rule holds as a database policy would, whichever route a caller tries.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                      | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ROW-LEVEL-DOOR-001 | Under each of the four rule families, the records list and its search leave out the row the rule hides from a member, and an admin lists it                                                                                                                    | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-002 | A member's single read of a row the rule hides answers exactly as a read of a record that does not exist, and an admin reads it                                                                                                                                | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-003 | An aggregate count equals the number of rows the caller's list holds: a member's leaves out the hidden rows, an admin's counts them                                                                                                                            | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-004 | A saved view lists no row the rule hides from a member, and an admin sees it in the same view                                                                                                                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-005 | A member's CSV export carries no row the rule hides, and an admin's export carries it                                                                                                                                                                          | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-006 | A member's trash lists no trashed row the rule hides, and an admin's trash lists it                                                                                                                                                                            | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-007 | An update of a hidden row, by the JSON route or the edit form, answers exactly as one of a missing record and writes nothing, while the member's own row and the admin's update go through                                                                     | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-008 | A delete of a hidden row, by the JSON route or the delete form, answers exactly as one of a missing record and deletes nothing, while the member's own rows and the admin's delete go through                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-009 | A restore of a trashed row the rule hides answers exactly as one of a missing record and leaves it in the trash, while the member's own row and the admin's restore come back                                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-010 | A batch update or batch delete (either route) naming a hidden row answers exactly as one naming a missing record and writes nothing                                                                                                                            | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-011 | A batch restore naming a trashed row the rule hides answers exactly as one naming a missing record and restores nothing                                                                                                                                        | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-012 | The bulk-update and bulk-delete forms naming a hidden row answer exactly as forms naming a missing record and write nothing                                                                                                                                    | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-013 | An upsert keyed on a hidden row's value never merges onto it: it answers as an upsert on a value no record holds, while the member's own row and the admin's upsert merge                                                                                      | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-014 | An import that skips duplicates never counts a hidden row as one: it answers as an import of a value no record holds, while the member's own row is skipped                                                                                                    | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-015 | A create reusing a unique value only a hidden row holds answers as a write out of reach, never a conflict naming it, while a value of the member's own row is a 409                                                                                            | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-016 | The history of a hidden row answers exactly as the history of a missing record, and an admin reads it                                                                                                                                                          | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-017 | The comment thread of a hidden row, read or posted to, answers exactly as one of a missing record, and no comment lands on it                                                                                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-018 | Marking a hidden row read answers exactly as marking a missing record read                                                                                                                                                                                     | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-019 | Pressing a record button on a hidden row answers exactly as pressing it on a missing record, and its automation does not run                                                                                                                                   | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-020 | The activity feed leaves out every entry of a hidden row, and an admin's feed holds them                                                                                                                                                                       | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-021 | A member's filter by linked record id on a many-to-many field (equals, in, notEquals) compares only the linked records she may read: the hidden record's id answers exactly as an id no record holds, and an admin's filter matches it                         | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-022 | isEmpty and isNotEmpty on a many-to-many field answer a member exactly as they answer an admin, so they tell nothing of a linked record she may not read                                                                                                       | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-023 | A list drawn on the server and filtered with eq on a many-to-many field draws, for a member, the same thing for a hidden linked record as for a missing one, and an admin's list draws the record linked to it                                                 | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-024 | A filter by linked record id on a single-column link field answers exactly the records whose read shows that id, since the key is the record's own value                                                                                                       | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-025 | A list drawn on the server and filtered on a many-to-many field by the id of a linked record in the trash, which the related table's row rule would let its reader read, draws what it draws for an id no record holds, as the records API answers that reader | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-026 | A batch sent to the sheet operations endpoint for a row the rule hides answers exactly as one sent for a record that does not exist and writes nothing, while the admin's batch on that row is stored                                                          | ✅     |
| APP-TABLES-ROW-LEVEL-DOOR-027 | The figures over a view count exactly the rows the view lists, never a hidden one, a filter naming the hidden row counts as one naming no record, and the admin counts them all                                                                                | ✅     |

### A filter through a link

A filter on a link field is a door onto the linked table. A filter must never
tell a record its caller may not read apart from a record that does not
exist, so it judges the linked records the caller's read shows: on a
many-to-many field, only the ids she may read are compared, and an id she may
not read matches as an id no record holds. A single-column link already
agrees with the read, because its key is the record's own value and the read
shows it. A view's saved filter, an automation's record list and the MCP list
tool read no caller condition through a many-to-many link.

A record in the trash is a missing record to such a filter too, as it is to the records API, which reads only live linked records when it narrows the ids (APP-TABLES-ROW-LEVEL-DOOR-025). A value copied from a linked record in the trash is already empty, since a lookup copies from live records only, so a page's lookup needs no extra judgement for it.

### Implementation References

- **Guard**: `src/presentation/api/tables/row-level-guard.ts`, its unit parity test `row-level-guard-parity.test.ts`
- **Read-access plan**: `src/domain/models/app/tables/read-access-plan-service.ts`
- **Pattern**: `docs/architecture/patterns/authorization-dual-layer-architecture.md`

---

## Regression Tests

| Spec ID                                | Workflow                                                                                                | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| `APP-TABLES-ROW-LEVEL-DOOR-REGRESSION` | A member is refused the hidden row of every rule family on every door, and the admin reaches it on each | `[x]`  |
