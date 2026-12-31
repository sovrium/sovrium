# Table Answer Columns from a Form

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns-from.ts`
> **API Schema**: `src/domain/models/api/admin/forms/submissions-list.ts`
> **E2E Specs**: `specs/pages/data-components/data-table/columns-from-form.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`columnsFrom: { form }` on a `table` bound to a form's submissions list: one column per answer the form collects, after the columns the author writes.

A submissions inbox reads a system source whose rows are an envelope — status, received time — around the answers in `body`. The envelope is the same for every form, so its columns are authored. The answers differ per form, so they are derived: one column per field that carries a value (a section heading carries none), in the form's order, headed by the field's label and drawn the way the grid draws that field type. With `form: $param.form` one page definition is an inbox over every form the app declares, exactly as `dataSource.table: $param.table` with `columnsFrom: table` is a records explorer over every table.

Answers reach a reader only through the reveal gate of the submissions list: an admin, on an instance that allows body capture, asking for them. A reader who could never fill an answer column gets none.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMNS-FROM-FORM: Table Answer Columns from a Form

**As a** developer building a back office over the forms my app declares,
**I want to** have one inbox page whose columns are each form's own questions,
**so that** an admin reads what people answered without me writing a page, or a column list, per form.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                  | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-001 | Show the written columns first, then one column per answer of the form the address names, each row holding its own answers | ✅     |
| APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-002 | Show another form's questions and answers when the same page is opened for that form                                       | ✅     |
| APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-003 | Answer 404 when the address names a form the app does not declare, rather than an empty inbox                              | ✅     |
| APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-004 | Give a read-only viewer no answer column and no answer, where an admin on the same instance gets them                      | ✅     |
| APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-005 | Give an admin no answer column either where the instance does not allow body capture                                       | ✅     |
| APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-006 | Draw each answer the way its field type is drawn: a checkbox answer as a yes or no mark, never the word true               | ✅     |
| APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-007 | Refuse at startup a form source over a table binding, and one naming a form the app does not declare                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns-from.ts`
- **API Schema**: `src/domain/models/api/admin/forms/submissions-list.ts` (`?reveal=true`, `body`, `total`)
- **E2E Spec**: `specs/pages/data-components/data-table/columns-from-form.spec.ts`
- **Decision**: DEC-612 in `docs/user-stories/decisions.md`

### Implementation Notes

- **Where the form name is read.** On the column source itself, `columnsFrom: { form }`, never parsed back out of the endpoint URL. A literal name must be a declared form (refused at startup otherwise); `$param.<segment>` must be a segment of the page path, and a segment naming no declared form answers 404 — resolved before the generic `$param` pass, as the route-bound table is.
- **Requires a system source.** `columnsFrom: { form }` beside `dataSource.table` is refused: a table's rows carry no `body`. `columnsFrom: table` has two rules of its own (requires `dataSource.table`, exclusive with `columns`).
- **`columns` may lead.** Form-derived columns cover the answers only, so authored envelope columns (status, received) stand beside them and come first.
- **Derived column.** `field: body.<name>`, header = the form field's `label` (a `$t:` key resolved in the page language), else the field name; a section heading yields none; the cell renderer is the grid's own for the field's type (a table-bound field takes its column's type; a standalone field maps its `inputType`). Not sortable, not filterable, not editable: the list sorts and searches its envelope, never the answers.
- **Who gets the columns.** Only a caller who could be shown the answers — an admin-equivalent role where `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true`. Everyone else gets the authored columns alone.
- **Not in scope here.** A record drawer whose sections follow the form's `fieldGroups` belongs to the record-drawer work.

## Regression Tests

| Spec ID                                             | Workflow                                                                                | Status |
| --------------------------------------------------- | --------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-DATA-TABLE-COLUMNS-FROM-FORM-REGRESSION` | One inbox page reads every form, with its answers for an admin and without for a viewer | `[x]`  |

---

## Coverage Summary

| User Story                                            | Title                            | Spec Count       | Status   |
| ----------------------------------------------------- | -------------------------------- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMNS-FROM-FORM | Table Answer Columns from a Form | 7 + 1 regression | Complete |
