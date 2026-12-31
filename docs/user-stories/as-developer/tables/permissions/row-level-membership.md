# Row Rules By Grant Role And Membership

> **Feature Area**: Tables — Permissions (server-side row-level enforcement)
> **Schema**: `src/domain/models/app/tables/row-level-permissions.ts` (`RowLevelFilterOperatorSchema`, the `assignment` path of `RowLevelPredicateSchema`) and `src/domain/models/app/pages/components/data-source.ts` (`CurrentUserPathSchema`)
> **E2E Specs**: `specs/tables/permissions/row-level-membership.spec.ts`
> **Parent story**: [Row-Level Permissions](./row-level-permissions.md), which this story extends
> **Decision**: DEC-578 in `docs/user-stories/decisions.md`

---

## Overview

Two rules teams model every day, such as "who is on this project", as data:

1. **A grant's role is visible to a rule.** A `user_access` grant names an
   account, the records of a scope table, and a role.
   `$currentUser.assignments.<table>` returns every record granted in the
   table; naming a role after it keeps the grants of that role, so a rule tells
   "the projects I manage" from "the projects I follow as a client".
2. **A field holding several values has an operator.** A many-to-many
   relationship and a `user` field with `allowMultiple` hold a list, and
   `contains` says "the request's project lists me among its managers"; `eq`,
   `neq` and `in` read the same list (`-017` … `-021`).

---

## US-TABLES-PERMISSIONS-ROW-LEVEL-MEMBERSHIP: Row rules by grant role and membership

**As a** developer building a portal where people hold different roles on different records,
**I want to** narrow a rule to the records a person is granted under one role, and to test that a person or a record is one of the values a field lists,
**so that** "the projects I manage" and "the requests of projects whose team includes me" are rules in the config instead of extra fields and one-manager-per-project workarounds.

### Configuration

The assignment path takes an optional `role`, in the structured form and in the
string form `$currentUser.assignments.<table>.<role>`:

```yaml
rowLevelPermissions:
  read:
    when:
      field: project
      operator: in
      value: { kind: currentUser, path: { kind: assignment, tableSlug: projects } }
  write:
    when:
      field: project
      operator: in
      value: $currentUser.assignments.projects.project-manager
```

`contains` tests membership in a field that holds several values, on the table's
own columns and one many-to-one relationship away:

```yaml
rowLevelPermissions:
  read:
    when:
      field: project.teams
      operator: contains
      value: $currentUser.assignments.teams
```

### Semantics

- **`role` on an assignment** keeps only the grants made under that role.
  Without it nothing changes: every record granted in the table counts. The
  same path resolves the same way in a row rule, in a page data-source filter
  (`$currentUser…`) and in an automation run started by a person, because all
  three read one resolver. A role the app does not declare in `auth.roles` is
  refused by `sovrium validate` and the boot, naming it.
- **`contains`** passes a row when the field holds the value. When the value is
  a list — a literal list or `$currentUser.assignments.<table>` — it passes when
  the field holds at least one of its values. An empty field, or an empty list,
  matches nothing. It is membership, never the text match `contains` means in a
  page filter.
- **Where `contains` applies**: a many-to-many relationship, and a `user` field
  with `allowMultiple: true`; on the table's own columns, or on a column of the
  row a many-to-one relationship points to (`project.teams`). The hop itself
  stays many-to-one: a chain through a many-to-many relationship is
  refused.
- **`eq`, `neq` and `in` on a field holding several values** compare the values
  in it. `eq` and `in` pass a row holding at least one of the compared values;
  `neq` passes a row holding something and none of them. A row whose field is
  empty, never set or emptied, passes neither, as with a field holding one
  value. A row rule reads the links as they are stored, whether or not the
  reader may read the linked record (DEC-2032).
- **A field holding one value refuses `contains`.** `sovrium validate` and the
  boot refuse it, naming the field and pointing at `eq` (one value) or `in` (a
  list). Treating it as `eq` was rejected: the rule would read as membership
  while doing equality, and a later change of the field to several values would
  silently change what it admits.
- **Every door agrees.** The list answers the rule in SQL; a single read, an
  update, a delete and the other doors answer it against the fetched row. Both
  must admit the same rows, on SQLite and on PostgreSQL. A server-rendered page
  and a hosted form are doors too: a bound list draws, and a form's
  relationship choice offers, exactly the rows the records API lists the same
  reader (`-013` … `-016`, see "Pages and hosted forms" below).

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                       | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ROW-MEMBERSHIP-001 | A read rule naming the assignments of one grant role shows the records of the projects granted under that role only; a project granted under another role is hidden from the list and answers 404               | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-002 | The string form `$currentUser.assignments.<table>.<role>` narrows a rule to one grant role exactly as the structured form does, on the list and on a single read                                                | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-003 | A write rule naming one grant role lets the project manager amend a record, while a client of the same project reads it and is refused the change with 404, the record unchanged                                | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-004 | A manual automation run applies a rule narrowed to one grant role: the run started by a client of the project fails and changes nothing, the run started by its manager completes                               | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-005 | A rule naming a grant role the app does not declare is refused by `sovrium validate`, naming the role and `auth.roles`; the same rule naming a declared role is valid                                           | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-006 | A read rule `contains` on a many-to-many relationship shows a record linked to the value among other links, and hides one not linked to it from the list, a single read and an update                           | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-007 | A read rule `contains` one relationship away (the many-to-many teams of the project a brief belongs to) shows the briefs of projects shared with one of the reader's teams and hides the others                 | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-008 | A read rule `contains` on a `user` field holding several people shows a record to each person it lists, and answers 404 to anyone else                                                                          | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-009 | A read rule `contains` one relationship away (the people listed on a request's project) shows the request to each of them                                                                                       | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-010 | A rule `contains` on a field holding one value is refused by `sovrium validate`, naming the field and pointing at `eq`; the same rule written with `eq` is valid                                                | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-011 | On SQLite, a read rule `contains` on a many-to-many relationship, with the reader's grants as the list, shows and hides the same records on the list and on a single read                                       | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-012 | On PostgreSQL, a read rule `contains` on a many-to-many relationship to a scope table, with the reader's grants as the list, shows a record linked to one of her projects and hides one linked to none          | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-013 | A page list over a table whose read rule is `contains` on a many-to-many relationship draws the records the records API lists the same member, and none it hides                                                | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-014 | A page list over a table whose read rule is `contains` on a `user` field holding several people draws the records the records API lists the same member, and none it hides                                      | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-015 | A page list over a table whose read rule follows a relationship draws the records the records API lists the same member, and none it hides                                                                      | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-016 | A hosted form offers a member, in each relationship choice, the records the records API lists her under a `contains` rule and under a rule that follows a relationship, and nothing it hides                    | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-017 | A read rule `neq` on a `user` field holding several people hides a record from each person it lists, alone or among others, on the list, a single read, an update and a delete, and hides one listing no one    | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-018 | Write and delete rules `neq` on a `user` field holding several people keep each person it lists from changing or deleting a record she reads, and let a person it does not list do both                         | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-019 | A read rule `eq` or `in` on a `user` field holding several people shows a record to each person it lists, alone or among others, as `contains` does, whatever the field is called                               | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-020 | A read rule on a many-to-many relationship compares its links on every door: `neq` hides a record linked to the value, alone or among others, and one with no link; `in` shows exactly the records linked to it | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-021 | A read rule `neq` one relationship away, the people listed on the project of a request, hides the request from each of them, and hides one whose project lists no one                                           | ✅     |
| APP-TABLES-ROW-MEMBERSHIP-022 | Under a read rule `neq` on a many-to-many relationship, the RSS feed of a collection and the app's own not-found page show a visitor the records the records API lists her, and no other                        | ✅     |

### Depends on: a `user` field holding several people (`-008`, `-009`)

For example, `project.managers contains $currentUser.id` reads
`managers` a `user` field with `allowMultiple: true`: a list of account ids
(DEC-579), specified in [User Fields](../field-types/advanced/user.md)
(`-014` … `-022`), with its erasure in `API-ACCOUNT-DELETE-047`. Because the
list sits on the row, a `contains` on the table's own list can be answered from
the row itself; one hop away (`project.managers`) it is answered like any other
chain.

### Pages and hosted forms (`-013` … `-016`)

The records API answers a rule that follows a relationship (`site.client`) or
uses `contains` by looking the matching ids up once per request. A
server-rendered page and a hosted form judge a row in memory.

Pages and hosted forms load the same per-request lookup the records API
loads, once per check (DEC-582), so each of the three rule shapes shows a
member the same rows on every door: the bound list (`-013` for a many-to-many
relationship, `-014` for a list of people, `-015` for a rule one relationship
away) and each relationship choice of a hosted form (`-016`). The records API
read is the control in each criterion. Pointers: `rowCheckOf`
(`src/presentation/render/resolve/row-rule-read-check.ts`) builds the check a
page applies; `ReaderRowRule.admits`
(`src/domain/models/app/tables/reader-row-rule-service.ts`) is what it calls,
and takes the reader's loaded context; a hosted form's choices are read through
`src/application/use-cases/forms/resolve-form-option-sources.ts`.

### Depends on: a many-to-many relationship to a scope table (`-007`, `-012`)

A table listed in `auth.scopeTables` is keyed by generated text, so the link
table of a many-to-many relationship to it keys it by text too. `-007` and `-012`
rely on it on PostgreSQL (`APP-TABLES-USERACCESS-025`); `-011` runs the same rule
on SQLite.

### Competitive Precedent

- **PostgREST / Supabase** — `cs` (contains) on array columns and
  `= ANY(array)` in row-level-security policies: membership is a first-class
  operator next to equality.
- **Airtable, Baserow, NocoDB** — filters on linked records and multiple
  collaborators offer "has any of" / "has all of" rather than equality; Sovrium's
  `contains` with a list is the "has any of" case, the one a scoping rule needs.
- **Notion** — "contains" on a Person or Relation property filters a database
  view to the pages that list the viewer, the pattern this story brings to a
  server-side rule.
- **Noloco** — per-record roles are modelled through a membership table; a grant
  with a role is Sovrium's equivalent, and `role` on the assignment path makes
  the role usable in a rule.

### Implementation References

- **Schema**: `src/domain/models/app/tables/row-level-permissions.ts`, `src/domain/models/app/pages/components/data-source.ts`
- **String form**: `src/domain/models/app/pages/current-user-ref.ts` (`$currentUser.assignments.<table>.<role>`)
- **Resolution**: `src/domain/models/app/tables/row-level-evaluator-service.ts` (assignments keyed by table and role; `contains` in the in-memory evaluator and in the SQL projection)
- **Chains**: `src/domain/models/app/tables/row-rule-chain-service.ts` (a multi-value column one hop away)
- **E2E Spec**: `specs/tables/permissions/row-level-membership.spec.ts`

---

## Regression Tests

| Spec ID                                | Workflow                                                                         | Status |
| -------------------------------------- | -------------------------------------------------------------------------------- | ------ |
| `APP-TABLES-ROW-MEMBERSHIP-REGRESSION` | A project desk scopes its records by grant role and by membership, on every door | `[ ]`  |
