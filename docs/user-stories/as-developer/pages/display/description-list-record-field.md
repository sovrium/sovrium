# Description List Record Field

> **Feature Area**: Pages - Display Components
> **Schema**: `src/domain/models/app/pages/components/component-types/display/description-list.ts`
> **E2E Specs**: `specs/pages/display/description-list-record-field.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

An entry takes `field` instead of `detail`; the detail is then drawn as a `record-field` would draw it. An item `fieldsFrom: table` stands for every field of the bound record the reader may read, derived from its table rather than named (`-012` … `-014`): the single-record counterpart of a grid's `columnsFrom: table`, so one page reads a record of whichever table its address names, headed by `$record._title` (`-015`), and answers 404 for an address naming nothing (`-016`). A list that derives with no record bound, or derives twice, is refused at boot (`-017`).

---

## US-PAGES-DISPLAY-DESCRIPTION-LIST-RECORD-FIELD: Description List Record Field

**As a** developer building a record sidebar,
**I want to** have description-list entries that draw a field of the bound record by its type,
**so that** dates read as dates, statuses as their labels, amounts as amounts, and an empty value as a muted em dash in any language.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                            | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DESCRIPTION-LIST-FIELD-001 | Draw each field detail by its type, not as the stored value                                                                                                                                                                          | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-002 | Draw an empty field as a muted em dash, the way a record-field draws it, and keep its row — on a page in any language, never an English placeholder                                                                                  | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-003 | Draw a multi-select field entry as one chip per option label, on SQLite and PostgreSQL alike                                                                                                                                         | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-004 | Draw a user field as the person's name and a relationship field as the linked record's display field, never the stored id                                                                                                            | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-005 | Format a field the way its definition says — a formula declaring `format: currency` reads as an amount in the page language, as a table cell reads it                                                                                | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-006 | Draw a text detail in the format it names, the way a grid column with the same format reads the same value                                                                                                                           | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-007 | Draw a `multiple-attachments` field whose files were uploaded with the record as one link per file, each named after its file and serving it, on a collection page and on a page bound to one record, on SQLite and PostgreSQL alike | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-008 | Draw an empty `multiple-attachments` field as the muted em dash, with no link, on a collection page and on a page bound to one record                                                                                                | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-009 | Draw a many-to-many field as each linked record's display field, and only those, on a collection page and on a page bound to one record                                                                                              | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-010 | Name each attachment link a `record-field` and a description-list entry draw after the file's name, not its storage key, as the grid names it                                                                                        | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-011 | Name an attachment stored with its name after that name, and show a key without an upload prefix as it is, each link keeping its address                                                                                             | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-012 | Draw every field of the record a page binds from its address with an item `fieldsFrom: table`, in the table's order, each under its label or its name made readable and drawn by its type, for whichever table the address names     | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-013 | Leave out a derived field the reader may not read, its value nowhere on the page, and draw it for a reader who may                                                                                                                   | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-014 | Draw the derived fields after the pairs the list names, leaving out a field another pair already names                                                                                                                               | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-015 | Head a page bound to one record with `$record._title`: the record's first text field holding a value, else its id, the name its record sheet gives it                                                                                | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-016 | Answer 404 for an address naming a table the app does not declare, or a record its table does not hold, on a page binding its record from `$param.table`                                                                             | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-017 | Refuse at boot a list deriving its fields with no record bound from a table, or deriving them twice, naming the page                                                                                                                 | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-018 | Draw a write-only field of the derived record under its name as « Set » when a value is stored and « Not set » when none is, never the value itself, as the record sheet does                                                        | ✅     |
| APP-PAGES-DESCRIPTION-LIST-FIELD-019 | Draw the chips of a single-select or multi-select entry by their option labels in the page language when a label is a translation key                                                                                                | ✅     |

### Implementation Notes

- **A multi-select reads the same on both engines ([DEC-468](../../../decisions.md)).** `-003`: PostgreSQL hands back a list and SQLite its text. The entry reads the stored list the way page text does, so both engines draw one chip per label.
- **A person and a linked record read by name.** `-004`: a `user` field stores an account id and a `relationship` field the linked row's id. Drawn by its type, each reads as what a reader recognises — the person's name, the linked record's display field — the way the grid and the record picker show them. A `record-field` over the same fields reads the same names (`APP-PAGES-RECORD-DETAIL-039`).
- **An empty value is a muted em dash; an amount reads as an amount.** `-002`, `-005`. The dash is what `record-field` draws, so an empty value needs no word in any language. An entry bound to a formula declaring `resultType: number`, `format: currency`, `currency: EUR` reads `300,00 €` on a French page, as the same field does in a table column: the entry formats the value from the field's definition.
- **A text detail can name a format ([DEC-782](../../../decisions.md)).** `-006`: a text detail bound to an endpoint (`detail: $record.startedAt`) has no field type to draw by. Its optional `format` key takes the `ColumnFormatSchema` vocabulary a grid column and a `record-field` take (`day-relative-time`, `duration`, `short-date`, `time-ms`, …), applied to the resolved detail exactly as the column applies it.
- **Files and many-to-many links read as what the record holds.** `-007` … `-009`. A `multiple-attachments` field draws one link per file on both engines, an empty list reads as the dash, and a many-to-many field reads the links the records API loads.
- **An attachment link is named after its file.** `-010`, `-011`. An upload is stored under a key that prefixes the file's name with a unique id (`<uuid>-charte.pdf`). The link a `record-field` and a description-list entry draw is named by the rule the edit form and the grid use: the name stored with the file when there is one, else the key without its upload prefix, else the key as it is. The records API answers with keys and addresses, and no file name.
- **Option labels read in the page language.** `-019`: an option whose `label` is a translation key (`$t:status.prospect`) draws its chip with the translated label, on a single-select and a multi-select alike, as the grid, a board card and a form do.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/description-list.ts`
- **E2E Spec**: `specs/pages/display/description-list-record-field.spec.ts`

## Regression Tests

| Spec ID                                         | Workflow                                                                   | Status |
| ----------------------------------------------- | -------------------------------------------------------------------------- | ------ |
| `APP-PAGES-DESCRIPTION-LIST-FIELD-REGRESSION`   | A reader scans a record’s facts drawn by their types                       | `[x]`  |
| `APP-PAGES-DESCRIPTION-LIST-FIELD-REGRESSION-2` | A reader sees the colours of an item as labelled chips on both engines     | `[x]`  |
| `APP-PAGES-DESCRIPTION-LIST-FIELD-REGRESSION-3` | A reader sees who a request is assigned to and which project it belongs to | `[ ]`  |

---

## Coverage Summary

| User Story                                     | Title                         | Spec Count        | Status   |
| ---------------------------------------------- | ----------------------------- | ----------------- | -------- |
| US-PAGES-DISPLAY-DESCRIPTION-LIST-RECORD-FIELD | Description List Record Field | 19 + 3 regression | Complete |
