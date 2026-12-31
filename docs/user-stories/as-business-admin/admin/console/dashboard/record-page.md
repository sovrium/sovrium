# US-ADMIN-CONSOLE-DASHBOARD-RECORD-PAGE: Read one record on a page of its own

> **Feature Area**: Native Admin Dashboard — Per-domain dashboards (tables, a record's own page)
> **Schemas** (presentation-layer):
>
> - API reference — `src/domain/models/api/tables/records.ts` (the record response shape)
> - Component reference — `description-list` item `fieldsFrom: table` (`src/domain/models/app/pages/components/component-types/display/description-list.ts`), the single-record counterpart of the grid's `columnsFrom: table`
>
> **API Routes**: consumes `GET /api/tables/:t/records/:id`
> **E2E Specs**: `specs/admin/console/dashboard/record-page.spec.ts`
> **Decision**: [DEC-1300](../../../../decisions.md), [DEC-1325](../../../../decisions.md), [DEC-1334](../../../../decisions.md), [DEC-1338](../../../../decisions.md), [DEC-1386](../../../../decisions.md)
> **Status**: `[x]` Complete

---

## Overview

A record opens in a sheet over its table's grid (`US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER`). The sheet is the place to change a record. This page is the place to read one: it gives each record an address of its own that an operator can keep, share with a colleague or come back to, and it changes nothing.

The page shows exactly what the records API shows the operator for that record, its links and the values it draws from related records (DEC-1386). It is held to the console's guide, that a child could use it: the record's name as the heading, every field as plain text under its name, one visible way back to the table, and every other action behind one "More".

### The platform behaviour behind it

Three pieces of platform behaviour carry the page (DEC-1334): a description list item, `fieldsFrom: table`, that draws one record's readable fields without listing them by name; a `$record._title` token, so the heading is the record's name as its sheet names it; and a page binding its record from `$param.table`, which draws the record or answers 404. Their own coverage is in the platform tree (`APP-PAGES-DESCRIPTION-LIST-FIELD-012` … `-017`).

### Vision alignment

The console reads; it never edits the config (ADR-022). A page that shows a record and lets an operator send its address to someone else is the read half of the record, made addressable, and adds no write.

---

## US-ADMIN-CONSOLE-DASHBOARD-RECORD-PAGE: Read one record on a page of its own

**As a** Sovrium admin,
**I want to** open a record on a page of its own that shows it and changes nothing,
**so that** I can read it calmly, keep its address, and send it to someone without risking an edit.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                                                                        | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DASHBOARD-RECORD-PAGE-001        | At `/_admin/records/<table>/<id>`, at 1280 and at 390 wide, the page is headed by the record's name and shows every field the operator may read as text under its name; it offers no field to type in and no Save; a visible link leads back to the table's records without opening a menu; and the record's other actions sit behind one "More" | ✅     |
| ADMIN-DASHBOARD-RECORD-PAGE-002        | An address naming a record the table does not hold, or a table the app does not declare, answers 404 with the console's Page not found and its way back                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-RECORD-PAGE-003        | A write-only field reads « Set » or « Not set » under its name on the record page, never its value, which is nowhere in the page                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-RECORD-PAGE-004        | For a console operator who is not admin-equivalent, a record the table's row rule lets her read opens on its page, and a record it hides from her answers 404 with the console's Page not found, as the records API answers 404 for it; nothing the hidden row holds is drawn                                                                    | ✅     |
| ADMIN-DASHBOARD-RECORD-PAGE-005        | On a record's page, a link to a record of another table is named when the operator may read that record, and a linked record its row rule hides from her is not named anywhere on the page                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-RECORD-PAGE-006        | On a table with no row rule, a record the records API answers 404 for a console operator who may read none of its fields answers 404 with the console's Page not found on its page, and nothing about it is drawn, not even whether a write-only field is set                                                                                    | ✅     |
| ADMIN-DASHBOARD-RECORD-PAGE-007        | On a record's page, a value copied from a linked record, and a formula over it, are drawn when the console operator may read that linked record, and are not drawn, under any form, when its row rule hides it from her, exactly as the records API returns that record to her                                                                   | ✅     |
| ADMIN-DASHBOARD-RECORD-PAGE-008        | On a record's page, a count that the operator's list of the related table narrows, and a formula over it, are not drawn, as the records API withholds them from her; a count and a rollup the records API returns her are drawn as it returns them                                                                                               | ✅     |
| ADMIN-DASHBOARD-RECORD-PAGE-REGRESSION | An operator reads a record on its page, goes back to its table, and an unknown record is a 404                                                                                                                                                                                                                                                   | ✅     |

### Implementation References

- **E2E Spec**: `specs/admin/console/dashboard/record-page.spec.ts`
- **Console config**: `src/admin/config/pages/data/dashboard-data-record.page.json`
- **Record read**: `GET /api/tables/:t/records/:id`, shaped by `src/domain/models/api/tables/records.ts`

## Out of scope

- Changing the record: the sheet over the grid does that (`US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER`).
- Stepping to the previous or next record ("1 of N"), and the record's inbound links: neither is on the page (DEC-1300).
- A reader with no console access: the console is admin-tier gated before any page renders, which is not restated here. A console operator whose table rules hide a record from her is in scope (-004, -005, -006), and so are the values a record copies or counts from related records she may not read (-007, -008).

## Dependencies

- The platform capability of DEC-1334 (`US-PAGES-DISPLAY-DESCRIPTION-LIST-RECORD-FIELD`, `APP-PAGES-DESCRIPTION-LIST-FIELD-012` … `-017`): the derived fields, the `$record._title` heading, and the `$param.table` page binding.
- `US-ADMIN-CONSOLE-DASHBOARD-NOT-FOUND-IN-SHELL` — the Page not found `-002` lands on.

## Implementation Notes

- The page shape: path `/records/:table/:id`, `requires: [tables]`, page `dataSource: { table: $param.table, mode: single, param: id }`, the console shell with the same breadcrumb as the records grid (its last crumb the record), a heading of `$record._title`, a `description-list` whose items are `[{ fieldsFrom: table }]`, the back link to `/records/<table>`, and a "More" menu holding Copy link and Open in the sheet. The sheet's header carries an "Open page" link to it.
