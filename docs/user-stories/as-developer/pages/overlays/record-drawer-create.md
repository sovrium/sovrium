# Record Drawer Create Mode

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/action-client.ts`, `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-create.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

Part of the generic record drawer: a sheet bound to a table that declares no `recordFields`, no `title` and no `related`, the drawer the operator console mounts for every table and the one any page gets by naming a table. Its siblings are `record-drawer-typed-controls.md`, `record-drawer-chrome.md`, `record-drawer-tabs.md` and `record-drawer-create.md`.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-CREATE: Record Drawer Create Mode

**As a** developer giving a table a record drawer,
**I want to** have the drawer opened with no record create one, from a page button or from its own address,
**so that** a reader creates a record in the same drawer she edits it in, with the same controls and the same refusals.

### Configuration

```yaml
pages:
  - name: quotes
    path: /quotes
    components:
      - type: button
        content: New quote
        action: { action: openSheet, component: quote-drawer }
      - type: table
        dataSource: { table: quotes }
        onRowClick: { action: openSheet, component: quote-drawer }
      - type: sheet
        id: quote-drawer
        dataSource: { table: quotes }
```

### Behaviour

- Opened by a trigger that carries no record — a page button whose action is `openSheet` — or by the address `?record=new`, the drawer is headed "New (table label)" — "New record" when the table declares no `label`, since its name is often a plural and the singular is never guessed from it — shows every writable field empty or at its declared default, and marks the required ones with an asterisk explained under the heading.
- Save creates the record, closes the drawer and refreshes the list. A required field left empty is refused before anything is sent.
- A refused create keeps the drawer open with what was typed: each refused field is marked and described by its message, and a failure about no field shows one alert, never the response body — as the grid's create dialog does.
- A create that gets no answer, the connection lost, keeps the drawer open with what was typed too, and says that it was not saved, in the page's language (`-016`). It is never sent again by itself.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                 | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DRAWER-CREATE-001        | A button opening the drawer with no record shows every writable field empty or at its default, marks the required ones, and names the address                                                                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-002        | Save creates the record, closes the drawer, and the new row appears in the grid                                                                                                                                                           | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-003        | A create refused with field errors keeps the drawer open with what was typed and draws each message under its field                                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-004        | A create that fails for a reason about no field keeps the drawer open and shows one alert, never the response body                                                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-005        | A required field left empty is refused before anything is sent                                                                                                                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-006        | The address of a new record opens the drawer ready to create one                                                                                                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-007        | A required single-valued relationship left blank is refused before anything is sent, on its own picker: the picker is marked invalid and described by "<label> is required", and the drawer stays open in create mode with what was typed | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-008        | A create refused with an error naming a relationship draws the message on its picker, which is marked invalid, and keeps the drawer open with what was typed                                                                              | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-010        | Over a table that declares no `label`, the create drawer is named and headed "New record", never with the table name                                                                                                                      | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-011        | A field with a default that the reader did not touch is left out of the create, so the server resolves its default (`$currentUser` makes the reader the owner)                                                                            | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-012        | A user picker over a field defaulting to `$currentUser` never shows the token, and saved untouched makes the reader the owner                                                                                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-013        | On a page in another language a create that fails for a reason about no field says so in the page language                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-014        | A text default that merely starts with a dollar sign ("$5 plan") is pre-filled in its control, and saved untouched it is stored as written; only a token the server resolves is left out of the control                                   | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-015        | A sheet that creates a record over a datetime defaulting to now, written `now` or `$now`, leaves the field empty, and the record is stamped with the moment it was written                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-016        | A new record whose connection is lost keeps the drawer open with what was typed, says in the page language that it was not saved, and is created once when saved again                                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-CREATE-REGRESSION | A planner creates a quote from "New quote", after the server first refuses its amount                                                                                                                                                     | ✅     |

### Implementation Notes

- **No `mode` key (DEC-613).** A row, card, event or related-row click always dispatches the record it was made on, and a deep link always names one; a page button with `action: openSheet` carries none. "Opened with no record" therefore means "create".
- **A table with no `label` (DEC-613).** `recordDrawer.newRecord` is `New {label}`. A table that declares no `label` has only its raw `name`, often a plural, and the singular is never derived from it (`table-display-name-service.ts`), so such a drawer is headed by the catalogue word `datatable.newRecord` ("New record", « Nouvel enregistrement »).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-client.ts`, `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
- **E2E Spec**: `specs/pages/overlays/record-drawer-create.spec.ts`

---

## Coverage Summary

| User Story                             | Title                     | Spec Count        | Status   |
| -------------------------------------- | ------------------------- | ----------------- | -------- |
| US-PAGES-OVERLAYS-RECORD-DRAWER-CREATE | Record Drawer Create Mode | 15 + 1 regression | Complete |
