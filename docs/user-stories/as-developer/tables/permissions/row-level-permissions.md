# Row-Level Permissions (Defense-in-Depth)

> **Feature Area**: Tables — Permissions (server-side row-level enforcement)
> **Schema**: `src/domain/models/app/tables/row-level-permissions.ts` (`RowLevelPermissionsSchema`)
> **E2E Specs**: `specs/tables/permissions/row-level-permissions.spec.ts`

---

## Overview

Row-level permissions evaluate **server-side** at the API layer, providing
defense-in-depth on top of role-based `tablePermissions` and
`dataSource.filter`. The `when` predicate is a `field / operator / value`
triple that scopes records — typically using a `$currentUser` reference to
filter by the requesting user's identity, role, or assignments.

**Critical security property**: unauthorized direct access to a record
(via `GET /api/tables/.../records/:id`) returns **404, not 403** — matching
Glide's Row Owners ("servers prevent users from downloading rows they don't
own") and Stacker's posture. This prevents enumeration attacks: an attacker
who tampers with record IDs cannot distinguish "exists but forbidden" from
"does not exist."

This pattern is **explicitly recommended** by Noloco's documentation:
"database permission rules will override any filters you have set on your
views" — meaning even a malformed page that forgets `dataSource.filter`
cannot leak records to an unauthorized user.

---

## US-TABLES-PERMISSIONS-ROW-LEVEL-PERMISSIONS: Row-Level Permission Predicates

**As a** developer,
**I want to** enforce row-level scoping at the API layer with a `when`
predicate that references `$currentUser`,
**so that** unauthorized users cannot read records outside their scope
even if a page or API client bypasses normal `dataSource.filter` rules.

### Configuration

```yaml
tables:
  - name: tickets
    fields:
      - name: title
        type: single-line-text
      - name: client_id
        type: single-line-text
    permissions:
      read: ['customer-admin', 'customer-member', 'engineer']
      create: ['customer-admin', 'engineer']
    rowLevelPermissions:
      read:
        when:
          field: client_id
          operator: in
          value: $currentUser.assignments.clients
      write:
        when:
          field: client_id
          operator: in
          value: $currentUser.assignments.clients
```

#### Composite predicate groups — `conditions` with structured `$currentUser` references

A `when` predicate may also be a composite **AND/OR group**: a `logic` operator
(`or` / `and`, default `and`) plus a `conditions` array, where each condition is
itself a `field / operator / value` triple. The `value` may use the structured
`$currentUser` reference form (`kind: currentUser` + a `path` describing a
`scalar` or `assignment` source) instead of the dotted string shorthand.
Composite groups are supported on every CRUD operation
(`read` / `create` / `write` / `delete`).

The schema also accepts an `activeAssignment` path, but no row-rule context
resolves it: `sovrium validate` and the boot refuse a rule that names it, in
either form. Scope a rule with `assignment` (`$currentUser.assignments.<table>`)
instead; the active scope narrows page data-source filters only (see
[current-user references](../../pages/data-components/data-binding/current-user-references.md)).

```yaml
tables:
  - name: tickets
    fields:
      - name: title
        type: single-line-text
      - name: client_id
        type: single-line-text
    permissions:
      read: ['customer-member', 'engineer']
      create: ['engineer']
      update: ['engineer']
      delete: ['engineer']
    rowLevelPermissions:
      read:
        when:
          logic: or
          conditions:
            - field: client_id
              operator: in
              value:
                kind: currentUser
                path:
                  kind: assignment
                  tableSlug: clients
            - field: id
              operator: in
              value:
                kind: currentUser
                path:
                  kind: assignment
                  tableSlug: projets
      create:
        when:
          logic: or
          conditions:
            - field: client_id
              operator: in
              value:
                kind: currentUser
                path:
                  kind: assignment
                  tableSlug: clients
      write:
        when:
          logic: or
          conditions:
            - field: client_id
              operator: in
              value:
                kind: currentUser
                path:
                  kind: assignment
                  tableSlug: clients
      delete:
        when:
          logic: or
          conditions:
            - field: id
              operator: in
              value:
                kind: currentUser
                path:
                  kind: assignment
                  tableSlug: projets
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                             | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-ROW-LEVEL-001           | `read.when` filters list/find queries to records matching the predicate                                                                                                                                                               | ✅     |
| APP-TABLES-ROW-LEVEL-002           | Direct GET of a record outside the predicate returns **404, not 403** (no enumeration)                                                                                                                                                | ✅     |
| APP-TABLES-ROW-LEVEL-003           | `write.when` rejects PATCH/PUT against a record outside the predicate                                                                                                                                                                 | ✅     |
| APP-TABLES-ROW-LEVEL-004           | `create.when` validates the new row at INSERT time (e.g., new ticket must reference a client in user's scope)                                                                                                                         | ✅     |
| APP-TABLES-ROW-LEVEL-005           | `delete.when` rejects DELETE against a record outside the predicate                                                                                                                                                                   | ✅     |
| APP-TABLES-ROW-LEVEL-006           | Better Auth global admin (`isUnrestricted=true`) bypasses row-level predicates                                                                                                                                                        | ✅     |
| APP-TABLES-ROW-LEVEL-007           | A direct GET of an in-scope record passes an `id`-keyed `read.when` predicate and returns **200**, while an out-of-scope id still returns **404**                                                                                     | ✅     |
| APP-TABLES-ROW-LEVEL-008           | A composite `read.when` OR-group filters **LIST** to rows matching EITHER branch; a row matching neither is hidden                                                                                                                    | ✅     |
| APP-TABLES-ROW-LEVEL-009           | A composite `read.when` OR-group returns **200** on GET-by-id when the record matches EITHER branch, **404** when it matches neither                                                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION    | User can complete full row-level enforcement workflow                                                                                                                                                                                 | ✅     |
| APP-TABLES-ROW-LEVEL-010           | A read rule that names no signed-in person filters an anonymous reader of the records API: published rows are listed, a hidden row answers 404                                                                                        | ✅     |
| APP-TABLES-ROW-LEVEL-011           | A collection page over such a rule opens a published row for an anonymous reader and answers 404 for a hidden one                                                                                                                     | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-2  | An anonymous reader of a publication reads what is published and nothing else                                                                                                                                                         | [ ]    |
| APP-TABLES-ROW-LEVEL-012           | `write.when` is also checked against the row as written: a PATCH that would move an in-scope record out of the caller's scope answers 404 and changes nothing                                                                         | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-3  | A scoped editor cannot move a record out of their own scope                                                                                                                                                                           | [ ]    |
| APP-TABLES-ROW-LEVEL-013           | A delete the table does not grant is refused to a member under a row-level rule, with the 404 a delete granted to admins only answers, and the row stays                                                                              | ✅     |
| APP-TABLES-ROW-LEVEL-014           | An update the table does not grant is refused to a member under a row-level rule, with the 404 an update granted to admins only answers, and the row is unchanged                                                                     | ✅     |
| APP-TABLES-ROW-LEVEL-015           | A create the table does not grant is refused to a member under a row-level rule, with the 404 a create granted to admins only answers, and no row is added                                                                            | ✅     |
| APP-TABLES-ROW-LEVEL-016           | A table whose permissions name no read grant is refused to a member under a row-level rule: list and single record answer as a table that does not exist, as its permission map does                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-017           | A table that grants members create, update and delete still lets one write the rows her row-level rule shows her, and a hidden row still answers 404                                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-4  | A member files, amends and deletes the trips her grant and her rule allow                                                                                                                                                             | ✅     |
| APP-TABLES-ROW-LEVEL-018           | A table inheriting its grants keeps its parent's refusals under a row-level rule: a delete the parent keeps for admins and a read of an admins-only parent both answer 404                                                            | ✅     |
| APP-TABLES-ROW-LEVEL-019           | An override that narrows an inherited read and delete to admins holds under a row-level rule: the list and the delete answer as a table that does not exist                                                                           | ✅     |
| APP-TABLES-ROW-LEVEL-020           | Restoring another tenant's trashed record answers as a missing record and leaves it in the trash                                                                                                                                      | ✅     |
| APP-TABLES-ROW-LEVEL-021           | A batch restore naming another tenant's trashed record answers as a missing record and restores nothing                                                                                                                               | ✅     |
| APP-TABLES-ROW-LEVEL-022           | A batch restore admits the role a scoped user holds through her assignment, as the single restore does                                                                                                                                | ✅     |
| APP-TABLES-ROW-LEVEL-023           | On SQLite, a member cannot delete a row a read rule comparing a checkbox with `neq true` hides from her. The delete answers as the read does, 404, and the row stays                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-024           | On SQLite, a member deletes a row a read rule comparing a checkbox with `eq true` shows her                                                                                                                                           | ✅     |
| APP-TABLES-ROW-LEVEL-025           | On SQLite, a member cannot amend a row a write rule comparing a checkbox with `neq true` locks: 404, the row unchanged                                                                                                                | ✅     |
| APP-TABLES-ROW-LEVEL-026           | On SQLite, a member amends a row a write rule comparing a checkbox with `eq true` opens to her                                                                                                                                        | ✅     |
| APP-TABLES-ROW-LEVEL-027           | Updating a row the read rule hides from its caller answers as a missing row (the same 404, the same body) and changes nothing, even where the write rule admits the row: an update must pass both rules                               | ✅     |
| APP-TABLES-ROW-LEVEL-028           | A batch update naming a row the read rule hides from its caller answers as one naming a missing row, and changes no row of the batch                                                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-029           | An upsert never matches a row the read rule hides from its caller: one whose only match is hidden answers exactly what creating that record answers, and neither updates the hidden row nor files a second row on its key             | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-8  | On SQLite, a member deletes and amends exactly the rows a boolean rule allows                                                                                                                                                         | ✅     |
| APP-TABLES-ROW-LEVEL-030           | A read rule comparing a number field with `neq 12.5` hides the `12.5` row from a single read, an update and a delete exactly as from the list. Each answers as a missing row, on both engines                                         | ✅     |
| APP-TABLES-ROW-LEVEL-031           | A read rule comparing a number field with `eq 12.5` opens the `12.5` row the list shows to a single read and an update, on both engines                                                                                               | ✅     |
| APP-TABLES-ROW-LEVEL-032           | A read rule comparing a date field with `neq` hides the same day from a single read, an update and a delete as from the list, on both engines                                                                                         | ✅     |
| APP-TABLES-ROW-LEVEL-033           | A read rule comparing a date field with `eq` opens the day the list shows to a single read, an update and the record's history, on both engines                                                                                       | ✅     |
| APP-TABLES-ROW-LEVEL-034           | A read rule comparing a date-and-time field with `eq` opens the instant the list shows to a single read, an update and the record's history, on both engines                                                                          | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-11 | A member reaches exactly the prices, days and instants the list shows her                                                                                                                                                             | ✅     |
| APP-TABLES-ROW-LEVEL-035           | A row rule on a multi-select field is refused before the app starts, naming the field                                                                                                                                                 | ✅     |
| APP-TABLES-ROW-LEVEL-036           | A row rule comparing a number field with text is refused before the app starts, saying to write the value as a number                                                                                                                 | ✅     |
| APP-TABLES-ROW-LEVEL-037           | A row rule comparing a date field with something that is not a date is refused by `sovrium validate`, saying to write the date as YYYY-MM-DD, and the same rule written as a date is valid                                            | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-12 | A row rule that cannot match its field is refused with what to write instead                                                                                                                                                          | ✅     |
| APP-TABLES-ROW-LEVEL-044           | A row rule naming `$currentUser.activeAssignment` is refused before the app starts, saying to use `$currentUser.assignments.<table>`; the same rule on the assignments of a table starts and scopes the reader                        | ✅     |
| APP-TABLES-ROW-LEVEL-045           | A row rule naming the active scope in its structured form is refused by `sovrium validate` with the same advice, and the structured assignments of a table are valid                                                                  | ✅     |
| APP-TABLES-ROW-LEVEL-046           | A row rule naming a column of a related row through a many-to-one relationship (`app_ref.created_by`) scopes every list, single read and update to the rows it names; a row it hides answers as a missing row, never 500              | ✅     |
| APP-TABLES-ROW-LEVEL-047           | A row rule chain the engine cannot follow (a first part that is not a relationship, a second part that is no column of the related table, or two relationships) is refused by `sovrium validate`, naming the table, the chain and why | ✅     |
| APP-TABLES-ROW-LEVEL-048           | Under an owner-only rule comparing `created-by` with `$currentUser.id`, each person lists, reads, amends and deletes only the rows they filed; another person's row answers as a missing row                                          | ✅     |
| APP-TABLES-ROW-LEVEL-038           | A row whose ruled field is empty, hidden from the list by a `neq` read rule, answers as a missing row to a single read and an update, and its activity entries are left out of the feed, on both engines                              | ✅     |
| APP-TABLES-ROW-LEVEL-039           | A create that leaves a field a `neq` create rule compares out is judged with the field's default, and refused as an out-of-scope create when the field has none, on both engines                                                      | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-13 | A member reaches no document the list hides for its empty status, and files only what the create rule admits once defaults apply                                                                                                      | ✅     |
| APP-TABLES-ROW-LEVEL-040           | Under a read rule naming the reader's email, a single read opens her own record, and a record whose compared field is empty answers exactly as a missing one                                                                          | ✅     |
| APP-TABLES-ROW-LEVEL-041           | Under a read rule naming the reader's email, the list holds her own records and no record whose compared field is empty                                                                                                               | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-14 | A customer reaches her own cases by her email address, and no case opened by nobody                                                                                                                                                   | ✅     |
| APP-TABLES-ROW-LEVEL-042           | Under a rule naming the signed-in person, a visitor with no session reads no record of a table open to everyone                                                                                                                       | ✅     |
| APP-TABLES-ROW-LEVEL-043           | Under a rule on a column the reader may not read, a single read opens the record the list shows her, without the column                                                                                                               | ✅     |
| APP-TABLES-ROW-LEVEL-REGRESSION-15 | A visitor reads no row a rule on the signed-in person scopes, and a member opens every deal her list shows                                                                                                                            | ✅     |

### A row rule judges a stored value by its field's type (`-030` to `-037`)

The records list answers a read rule in SQL; a single read, an update, a delete, a restore and the history fetch the row and answer the same rule in memory. Both give one answer.

The rule: **every gate that judges one row reads its typed fields as the list compares them** (a boolean as a boolean, a number as a number, a date as `YYYY-MM-DD`, a date-and-time as the UTC instant the write path stores), and compares a stored number with a value written as text as a number, so a row the list hides answers as a missing row to every other door (`-030`, `-032`) and a row the list shows is reachable by every door (`-031`, `-033`, `-034`).

A rule that cannot match its field's stored type is refused before the app starts, by `sovrium validate` and by the boot that runs the same validation, with what to write instead (`-035` to `-037`): a rule on a multi-select field, and a value whose type does not match the field (text on a number, a non-date on a date, anything but the UTC instant on a date-and-time, text on a checkbox). A `$currentUser` value stays valid on any field.

### A rule naming the reader's email (`-040`, `-041`)

The rule: **every door resolves `$currentUser.email` to the signed-in person's address**, as the
page does, so her own record is hers everywhere, and a record whose compared field is empty
satisfies the rule nowhere (`-040` single read, `-041` list).

### A signed-out visitor and a rule on a hidden column (`-042`, `-043`)

The rule: **a signed-out visitor never satisfies a rule that names the signed-in person** — none
of her `$currentUser` values resolves, and such a rule admits no row for her, in the list and in a
single read (`-042`); **a single read judges the rule on the stored row**, as the list does, and
only then strips the columns she may not read (`-043`).

### The same rule in an app with no `auth` block

An app with no `auth` block has no signed-in readers, so every reader is a visitor with no session
and the two rules above apply to her on every read path: a rule naming no one is judged as written,
and a rule naming the signed-in person admits no row. Pages, feeds and the search palette answer her
as the records API does, and so do the values a record copies from a related record through a
lookup, a hosted form's choices and the links it accepts, and the answer to a value already taken.
The operator console mounted into such an app is the only reader past these rules: it answers to its
host's sign-in. Criteria `APP-TABLES-PUBLIC-READ-019` … `-030` (`public-anonymous-read.md`);
decision DEC-1317.

### An empty field under a `neq` rule (`-038`, `-039`)

The rule: **an empty value satisfies no `eq`, `neq` or `in`, on every door**, as the list does. A row whose ruled field is empty, or a rule naming a field the table does not have, is a missing row to a single read, an update, a delete, the form paths, a restore, a record button, the history, comments, the MCP record tools, presence, real-time and the batch routes, all judged by the one shared evaluator, and the activity feed leaves its entries out (`-038`). A `create.when` rule is judged on the row as it will be stored: a field the body leaves out counts with its `default`, and one with no default is empty, so a `neq` create rule refuses it (`-039`).

### A row rule naming the active scope is refused (`-044`, `-045`)

`$currentUser.activeAssignment` is resolved in page data-source filters
only, and no row-rule context sets it, so a row rule naming it would match no
record.

The rule: **`sovrium validate` and the boot refuse a row rule naming
`$currentUser.activeAssignment`**, in either form and in any condition of a group, with the
advice to use `$currentUser.assignments.<table>`, which every door resolves (`-044` at boot,
`-045` by `sovrium validate`). The active scope stays a page data-source filter.

### A rule read through one relationship (`-046`, `-047`)

The rule (DEC-348): **a row rule may name a column of the row a many-to-one relationship points to, one relationship deep** — `<relationship>.<column>`. Every door judges it the same way: the list (in SQL, through the relationship), a single read, an update, a delete and the activity feed; a row the rule hides answers exactly as a missing row (`-046`). A row whose relationship is empty matches no rule that names its target, as an empty field does (`-038`). **Anything else is refused when the config is validated**, naming the table, the chain and why: a first part that is not a many-to-one relationship of the table, a second part that is not a column of the related table, and a chain through two relationships (`-047`). A chain that cannot be judged is never discovered as a `500`.

### Only the owner reaches a row (`-048`)

The most common row rule, and the one a reader used to database-level row policies looks for first: every signed-in person files rows and reaches only their own. It needs no new primitive. A `created-by` field is stamped by the engine on every create (a value the client sends is ignored), and one rule per operation compares it with `$currentUser.id`. `-048` pins the whole shape end to end on rows filed through the records API, not seeded by hand: the list, a single read, an update and a delete of another person's row each answer as a missing row, and the owner's own update and delete succeed. The recipe is published in the Table Permissions article.

### An operation the table does not grant stays refused under a row-level rule (`-013` to `-017`)

The rule: **the records API refuses what the permission map reports as refused, with or without row-level rules.** An operation the table does not grant answers exactly as one granted to admins only does — the same `404`, nothing written — and a table that grants no `read` answers as a table that does not exist. A declared grant keeps working, row-level rule included (`-017`). The same holds for grants a table inherits with `inherit` and narrows with `override` (`-018`, `-019`): a child is judged on the rules it ends up with, its own block and its parent's together.

- **Where**: `passesTableRoleGate` (`row-level-guard.ts`) evaluates the table-level grant on every row-level path — records list and single read, create, update, delete, bulk and form paths, CSV export — and denies an omitted operation once the block names any, as the evaluators of the plain path do (`permission-evaluator-service.ts`).

### A restore is checked against the trashed row (`-020` to `-022`)

A restore brings back a row from the trash, so it is the row in the trash that the row-level rule judges.

The rule: **a restore, single or batch, evaluates the row-level rule on the trashed row for the caller, with the same roles every other records path uses**, and a refusal answers exactly as a missing record does — nothing leaves the trash.

### A boolean rule judges a SQLite row as the records API reads it (`-023` to `-026`)

The rule: **every gate that judges one row reads its boolean fields as the records API reads them**, so a rule on a checkbox admits and refuses the same rows on SQLite as on PostgreSQL.

### A write is checked against the row it leaves behind (`-012`)

The rule (DEC-214): `write.when` is judged twice, on the row as it stands before the PATCH and on the row the PATCH produces, as PostgreSQL's row-level security does with `USING` and `WITH CHECK`. The refusal is the 404 an out-of-scope create answers. The records API and the MCP update tool behave alike (`APP-AI-MCP-RBAC-017`).

- **Where**: `src/presentation/api/tables/record-write-gates.ts:135` (`checkWritePredicate`) evaluates `write.when` on the fetched row, then on that row merged with the PATCH's fields (the values after coercion, before the write), and answers `forbiddenCreateScopeResponse` (`response-helpers.ts:50`) when that fails. The same merge serves `PUT` and the form-update path (`resolveFormUpdateAuth`, `record-write-gates.ts:199`, via `enforceFormMutationGate`, `row-level-guard.ts:385`).

### A rule that names no signed-in person (`-010`, `-011`)

The rule: a read rule that names no `$currentUser` is evaluated for a reader with no session exactly as for any other reader. Only a rule that names the signed-in person needs one, and an anonymous reader of such a table reads nothing (404 on a record, an empty or refused list).

- `-010` pins the records API: the published rows come back, a draft answers 404.
- `-011` pins the collection page: a published essay opens, a draft answers 404.

### Competitive Precedent

- **Glide** — "Glide's servers prevent users from downloading rows they
  don't own." Sovrium's 404-not-403 posture matches this directly.
- **Noloco** — Three-layer access model: permissions (DB) > visibility (UI
  conditional) > view filters (UI). Documentation explicitly states view
  filters are insecure if used as the only access boundary.
- **Stacker** — Ownership filter at the record level, server-enforced.
- **Server-only evaluation** — the predicate is evaluated on the server, so no
  parameter sent by the client can change it.

### Anti-Patterns Avoided

- **UI-only filtering as security**: `dataSource.filter` alone is
  insufficient — a malformed page or direct API call bypasses it.
  Row-level predicates fix this.
- **403 instead of 404**: Returning 403 leaks "this record exists." 404
  preserves enumeration resistance.
- **Hardcoded role enum**: Predicates use `$currentUser.role` (any string in
  `auth.roles`), not a hardcoded `'admin' | 'member' | 'viewer'` literal.

### Configuration: All Four CRUD Predicates

The `rowLevelPermissions` block accepts a `when` predicate per CRUD
operation (`read`, `write`, `create`, `delete`). Each is independently
optional — apps may configure a subset (e.g. read-only scoping) or all
four for full defense-in-depth.

```yaml
tables:
  - name: invoices
    fields:
      - name: client_id
        type: single-line-text
      - name: amount
        type: number
    permissions:
      read: ['customer-admin', 'customer-member', 'finance']
      create: ['finance']
      update: ['finance']
      delete: ['finance']
    rowLevelPermissions:
      read:
        when:
          field: client_id
          operator: in
          value: $currentUser.assignments.clients
      write:
        when:
          field: client_id
          operator: in
          value: $currentUser.assignments.clients
      create:
        when:
          field: client_id
          operator: in
          value: $currentUser.assignments.clients
      delete:
        when:
          field: client_id
          operator: in
          value: $currentUser.assignments.clients
```

The `create.when` predicate is enforced at INSERT time: the _new_ row's
`client_id` must satisfy the predicate. The `delete.when` predicate
restricts which existing rows the requester may soft-delete (matching the
`write.when` semantics for UPDATE).

### Configuration: Typed `$currentUser` Value References

Predicate values accept two equivalent forms:

1. **String-template sugar** (most readable in YAML):
   `value: $currentUser.assignments.clients`
2. **Typed discriminated union** (used by validators and tooling):
   `value: { kind: currentUser, path: { kind: assignment, tableSlug: clients } }`

Both forms decode to the same internal representation. The typed form is
useful when generating configuration from code or migrating from a
client-side UI builder. Three `path.kind` variants are supported:

```yaml
tables:
  - name: documents
    fields:
      - name: author_id
        type: single-line-text
      - name: project_id
        type: single-line-text
    permissions:
      read: ['author', 'reviewer']
      update: ['author']
      delete: ['author']
    rowLevelPermissions:
      # 1. scalar — current user's id, email, role, or isUnrestricted flag
      read:
        when:
          field: author_id
          operator: eq
          value:
            kind: currentUser
            path:
              kind: scalar
              name: id
      # 2. assignment — UUID array from user_access for a specific table
      write:
        when:
          field: project_id
          operator: in
          value:
            kind: currentUser
            path:
              kind: assignment
              tableSlug: projects
      # 3. assignment again — a create is admitted only into an assigned project
      #    (activeAssignment is not resolved in a row rule; validate and the boot refuse it)
      create:
        when:
          field: project_id
          operator: in
          value:
            kind: currentUser
            path:
              kind: assignment
              tableSlug: projects
      delete:
        when:
          field: author_id
          operator: eq
          value:
            kind: currentUser
            path:
              kind: scalar
              name: id
```

### Implementation References

- **Schema**: `src/domain/models/app/tables/row-level-permissions.ts` —
  `RowLevelPermissionsSchema`, `RowLevelPredicateSchema`,
  `RowLevelFilterOperatorSchema`
- **Re-exports**: `src/domain/models/app/tables/permissions.ts` re-exports
  the row-level schemas for backward-compatible imports
- **Resolver**: Z-1 `$currentUser` paths supply the value for the predicate
- **Junction**: Z-2 `user_access` junction supplies
  `$currentUser.assignments.<tableSlug>` UUID arrays

### Configuration: Composite `when` (AND / OR)

A rule such as _"the user may read a ticket if it belongs to one of their
assigned clients **OR** its id is one of their assigned projects"_ is written as
a **composite group**, in the shape of the automations' `ConditionGroup`:

```yaml
tables:
  - name: tickets
    permissions:
      read: ['customer-member']
    rowLevelPermissions:
      read:
        when:
          logic: or # 'and' (all must match) | 'or' (any must match) — default 'and'
          conditions:
            - field: client_id
              operator: in
              value: $currentUser.assignments.clients
            - field: id
              operator: in
              value: $currentUser.assignments.projets
```

**Contract:**

- `when` is EITHER a single triple OR a
  composite group `{ logic: 'and' | 'or', conditions: [...] }`.
- Each entry in `conditions` is itself a triple OR a nested group (so
  `(A AND B) OR C` is expressible).
- The composite predicate must be honored by BOTH enforcement paths: the
  post-fetch per-record evaluator (single-record GET / PATCH / DELETE) AND
  the SQL LIST-scoping clause, on BOTH Postgres and SQLite.
- 404-not-403 enumeration safety is preserved: a record matching neither
  branch is hidden (LIST) / 404 (GET-by-id), exactly as for a single triple.

**Where it is evaluated:**

- **Per record** — `src/domain/models/app/tables/row-level-evaluator-service.ts`
  recurses over a group, combining its conditions with `every` (`and`) or `some`
  (`or`).
- **In SQL** — the read rule is projected to a nested filter. An empty `in`
  inside an `or` group matches nothing for its own branch only, never for the
  whole rule.
