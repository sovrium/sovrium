# Viewer-Role Default Read Strip

> **Feature Area**: Tables - Permissions (built-in default rules)
> **Implementation**: `src/domain/models/app/tables/field-read-filter-service.ts` (`shouldExcludeForViewer`, `isFieldExcludedByDefaultRules`)
> **E2E Specs**: `specs/tables/permissions/viewer-role-read-strip.spec.ts`

---

## Overview

`viewer` is the most restricted built-in role and carries the broadest default
field exclusions.

This story is the **default-rules** counterpart to
[`field-read-strip-response-shapes`](./field-read-strip-response-shapes.md),
which covers the same six response shapes through an **explicit**
`permissions.fields` grant. The two branches are mutually exclusive by design:
`isFieldReadableByCaller` consults the built-in defaults only when the table
declares no `permissions.fields` (precedence step 4). Covering one branch proves
nothing about the other — and the defaults are the branch a config gets by
saying nothing, i.e. the one most apps actually run.

The default rules for `viewer` (`shouldExcludeForViewer`) are strict:

- every `email`, `phone-number` and `currency` field is excluded outright;
- everything else is excluded unless it is **both** `single-line-text` **and**
  named `name` or `title`.

The rules for `member` are much narrower — only a `currency` field named
`salary` is excluded — which is what makes `member` a usable positive control
for the viewer specs.

---

## US-TABLES-PERMISSIONS-VIEWER-ROLE-READ-STRIP: A Viewer Receives Only Viewer-Readable Fields

**As a** developer relying on the built-in default field rules rather than an
explicit `permissions.fields` block,
**I want to** have the `viewer` role's default exclusions applied on every
response shape that carries record data,
**so that** the most restricted role cannot recover an email, a phone number,
a currency amount or free-text notes through a create echo, an update echo, a
view, a CSV export or a realtime subscription.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                          | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEWER-READ-STRIP-001          | A single-record `GET` returns only the viewer-readable field, in both the envelope and the alias                                                                                                                                                                                   | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-002          | The `POST` 201 create echo hides the fields the viewer may not read, which the create stored                                                                                                                                                                                       | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-003          | The `PATCH` 200 update echo hides fields the viewer may not read                                                                                                                                                                                                                   | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-004          | A view-records response strips every non-viewer-readable field                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-005          | A CSV export carries only the readable column; naming the others cannot re-add them                                                                                                                                                                                                | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-006          | The realtime whitelist excludes every restricted column; `?fields=` cannot widen it                                                                                                                                                                                                | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-REGRESSION   | A viewer receives only the readable field through every shape above                                                                                                                                                                                                                | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-007          | Through the MCP list tool, a viewer receives only the title of each record when the table declares no field rules                                                                                                                                                                  | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-REGRESSION-2 | A viewer assistant reads titles only over MCP                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-008          | On a table whose every field the defaults hide from a viewer, the CSV export answers what the list answers: a header of the system columns (`id,createdAt,updatedAt`) and one line per record, never a headerless file of blank lines; the JSON export names each record by its id | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-009          | With `narrowToReadable: true` on a link to many records, a viewer listing records sees that link with only the linked records she may read (the list a member receives), and a link without it stays out of her record                                                             | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-010          | With the opt-in, reading the record by its id and exporting the table (CSV and JSON) show her the same narrowed link, and an opted-in link into a table she may not read stays out of her record                                                                                   | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-011          | With the opt-in, a viewer's assistant listing records through the MCP tools receives the same narrowed link                                                                                                                                                                        | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-012          | With the opt-in, a record page drawn on the server names for a viewer the linked records the records API lists her, and no other                                                                                                                                                   | ✅     |
| APP-TABLES-VIEWER-READ-STRIP-013          | `sovrium validate` and the boot refuse `narrowToReadable` on a link to one record, naming the table and the field; the same field as a link to many records boots                                                                                                                  | ✅     |

### Showing a viewer a link to many records (`-009` to `-013`, DEC-1368)

The defaults keep every link field out of a viewer's record. A relationship field that holds many links (`many-to-many` or `one-to-many`) may say `narrowToReadable: true`: the viewer default then reads the field instead of hiding it, and the field lists only the linked records she may read in the related table, by that table's `read`, its row-level `read` rule for her and its field rules. That is the narrowing the records API already applies to every reader shown a link (`API-TABLES-RECORDS-GET-039`), so a member and a viewer of the same app see the same linked records. Every surface agrees: the list (`-009`), the read by id and both exports (`-010`), the MCP tools (`-011`) and a record page drawn on the server (`-012`).

Fail closed, in every doubt:

- an opted-in link into a table she may not read at all stays out of her record (`-010`);
- a link without the opt-in stays out (`-009`);
- the key changes nothing on a table that declares `permissions.fields`, where those entries decide, and it never widens an entry that leaves the viewer out;
- on a link to one record it is refused by `sovrium validate` and the boot (`-013`).

Lookups, rollups and counts read through the link are fields of their own and stay under the defaults.

### Over MCP too (`-007`)

The same default rules reach an assistant: the MCP list tool, for a viewer's key on a table declaring no `permissions.fields`, returns each record's `title` and nothing else, while a member's key returns the body (the positive control).

### A viewer who may read no field still reads the rows (`-008`)

The defaults trim a record; they never hide it. On a table that declares no
`permissions.fields`, no scope and lets a viewer read its rows, a viewer
receives every row even when none of its fields is a single-line text named
`name` or `title`: the list hands her each record's `id`, `createdAt` and
`updatedAt` and an empty `fields`. That is the behaviour, not a side effect,
and every surface agrees with the list:

- the **data grid** shows those rows by their system columns, the dates in the
  page language (`APP-PAGES-DATATABLE-146`);
- the **CSV export** opens with the header `id,createdAt,updatedAt` and writes
  one line per record, the dates as timestamps a spreadsheet reads, the same way
  it writes a date field (`-008`), and "Export selected" from the grid does the
  same for the ticked rows (`APP-CSV-EXPORT-SELECTED-008`);
- the **JSON export** names each record by its `id` (`-008`).

An app that wants a viewer to see more names the fields in
`permissions.fields`; an app that wants her to see nothing takes `viewer` out of
the table's `read`.

### No write/read asymmetry

A value the caller may not read is never theirs to change (DEC-256, point 22),
so the default rules govern **write** too: a viewer with table-level `create`
may not write an `email` she may not read, and such a create is refused with
`404` (-002's control). The hidden fields therefore carry defaults, so a
viewer's create of a `name` alone stores an email, a salary and notes the create
echo must hide (-002); -003 patches `name` on a row already holding them.

A DB probe confirms the hidden values are on the row. It is not decoration:
without it the specs would also pass if the row held none of them — an
absence-only assertion cannot tell that from correct filtering.

### Oracle design (why these absence assertions can fail)

1. An `executeQuery` probe proves the excluded values ARE on the row, asserting
   `rowCount` / `rows[0].<col>` — never `toBeDefined()`, which is unfalsifiable
   for a helper that always returns a constructed object.
2. `name` is asserted PRESENT in the same response, so an empty payload or a
   changed shape fails loudly instead of satisfying the absence assertion.
3. The same request as `member` — which sees `email` and `notes` but not
   `salary` — proves the endpoint can serve those columns and that the viewer's
   exclusions are role-specific rather than "this endpoint returns `name` only".
   Control 3 doubles as coverage of the member default rule, the other half of
   `isFieldExcludedByDefaultRules`.

### Implementation References

- **Default rules**: `src/domain/models/app/tables/field-read-filter-service.ts` (`shouldExcludeForViewer`, `isSensitiveFieldType`, `isFieldExcludedByDefaultRules`)
- **Explicit-grant counterpart**: [`field-read-strip-response-shapes.md`](./field-read-strip-response-shapes.md)
- **E2E Spec**: `specs/tables/permissions/viewer-role-read-strip.spec.ts`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (field-level permission enforcement)

---

## Coverage Summary

| User Story                                   | Title                                | Spec Count               | Status   |
| -------------------------------------------- | ------------------------------------ | ------------------------ | -------- |
| US-TABLES-PERMISSIONS-VIEWER-ROLE-READ-STRIP | Viewer-role default field read strip | 13 @spec + 1 @regression | Complete |
