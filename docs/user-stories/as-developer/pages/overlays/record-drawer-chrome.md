# Record Drawer Chrome

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-chrome.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

Part of the generic record drawer: a sheet bound to a table that declares no `recordFields`, no `title` and no `related`, the drawer the operator console mounts for every table and the one any page gets by naming a table. Its siblings are `record-drawer-typed-controls.md`, `record-drawer-chrome.md`, `record-drawer-tabs.md` and `record-drawer-create.md`.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-CHROME: Record Drawer Chrome

**As a** developer giving a table a record drawer,
**I want to** have the drawer the table derives name the record, list its fields in order, say who changed it last, offer its record-level actions, and list the records of other tables that point at it,
**so that** a reader knows which record is open, can share, export or delete it, and can follow what points at it without leaving the drawer.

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

- A drawer with no `title` is named — in its heading, its accessible name and the page the server sends for its address — by the first single-line text, email, phone number or URL field holding a value, in declared order, else by the record's id. Long text and rich text never name a record.
- The fields are one list in the order the table declares them.
- A footer reads "Edited (how long ago) by (name)" when the table stamps changes, beside Cancel and Save; Cancel closes the drawer and discards an edit.
- Copy link puts the record's address on the clipboard. More actions offers Export as CSV, and Delete for a reader who may delete; there is no Duplicate.
- With no `related` declared, the drawer lists under "Linked from", per other table holding a relationship to this one, that table's plural label, how many of its records point here and the first five, each named by its own title. One opens in the same drawer, stacked, with "Back to" the record it was reached from.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                  | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DRAWER-CHROME-001        | A drawer with no title is named by the first text field holding a value, skipping numbers, long text and empty text                                                                                                                                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-002        | A record with no text value is named by its table's singular label and its id (« Quote 3 »), never by a bare number                                                                                                                                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-003        | A drawer opened from its address is already named by its record in the page the server sends                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-004        | The fields are one list in the order the table declares them                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-005        | The footer says when and by whom the record was last changed, beside Save; once a field is edited its dismiss button sits beside Save and discards the edit                                                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-006        | Copy link is the first item of More actions and puts the address of the record in its drawer on the clipboard; the header draws no Copy link button of its own                                                                                                                                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-007        | More actions exports the record as CSV and deletes it after a confirmation, and offers no Duplicate                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-008        | A reader who may not delete the record is offered no Delete                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-009        | A drawer that declares no related sections lists, per other table pointing at the record, its count and first five records under "Linked from"                                                                                                                                                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-010        | A record under "Linked from" opens in the same drawer, stacked, and Back returns to the record it was reached from                                                                                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-011        | A sheet opened to create a record, and the command palette's create dialog, are headed in sentence case — "New quote", "New quote record", never "New Quote" — while a label opening on an acronym keeps it ("New VAT rate")                                                                                               | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-013        | The sheet has one Close, the one in its header: with nothing changed the footer draws no dismiss button beside Save, and once a field is edited it offers « Discard changes », which closes the sheet and drops the edit. A sheet never offers « Cancel » when there is nothing to cancel                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-014        | A reader whose group the table lets delete and edit is offered Delete and Save in the record sheet, exactly as the records API accepts them from her                                                                                                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-012        | The sheet header holds Previous, Next, More actions and Close as one row of square icon buttons right of the title, each still named by its word for assistive technology and each still acting — no second row of text buttons under the header                                                                           | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-015        | A reader under field rules opens the record sheet: "Linked from" lists only the fields she may read, leaves out a table whose link back to the record she may not read, or none of whose fields she may read, and nothing she may not read reaches the page                                                                | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-016        | A reader under field rules sees in the record sheet each value she may read, the title the record goes by, and each "Linked from" record once under its own title, while a value hidden from her is nowhere in the page                                                                                                    | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-017        | A record sheet takes the width its `drawerSize` names, as a plain sheet does (`sm` 256px, `lg` 512px, `full` the screen), and with none declared keeps its 512px                                                                                                                                                           | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-018        | The record sheet's Export as CSV writes each cell the way every other CSV export does: a text value opening with `=`, `+`, `-`, `@`, a tab or a carriage return gains a leading `'`, and a number is written as it is                                                                                                      | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-019        | A record sheet holding an unsaved edit asks « Discard changes? » before Escape, a press outside it, its Close, or Previous and Next let it go: « Keep editing » returns to the sheet with the edit in place, « Discard » drops it and goes on. A sheet holding no edit closes without asking                               | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-020        | A sheet opened to create a record asks « Discard changes? » before Escape, a press outside it or its Close let typed values go: « Keep editing » returns with them in place, « Discard » closes it and creates nothing. With nothing typed, or every value cleared back to empty, it closes at once, and saving never asks | ✅     |
| APP-PAGES-RECORD-DRAWER-CHROME-REGRESSION | A planner reads a quote headed by its reference, follows a visit that points at it and back, copies its link, exports it and deletes it                                                                                                                                                                                    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
- **E2E Spec**: `specs/pages/overlays/record-drawer-chrome.spec.ts`

---

## Coverage Summary

| User Story                             | Title                | Spec Count        | Status   |
| -------------------------------------- | -------------------- | ----------------- | -------- |
| US-PAGES-OVERLAYS-RECORD-DRAWER-CHROME | Record Drawer Chrome | 20 + 1 regression | Complete |
