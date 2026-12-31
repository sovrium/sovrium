# Record Drawer Visible When

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-visible-when.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A record sheet shows the fields and footer buttons that belong to the record it opened, and no others. A `recordFields` entry and a footer action each take `visibleWhen`: the same per-record condition a grid's action column takes, read against the open record. A rejection reason appears on a rejected claim only; Approve and Reject appear on a pending claim only.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-VISIBLE-WHEN: Record Drawer Visible When

**As a** developer configuring a record sheet,
**I want to** show a field or a footer action only when the open record meets a condition,
**so that** a reader sees the reason on a rejected claim, the decision buttons on a pending one, and nothing that does not apply to the record in front of them.

### Configuration

```yaml
pages:
  - name: tickets
    path: /tickets
    components:
      - type: sheet
        id: ticket
        dataSource: { table: tickets }
        recordFields:
          - { name: subject, type: single-line-text }
          - { name: status, type: single-line-text }
          - { name: resolution, type: long-text, visibleWhen: { field: status, eq: closed } }
        actions:
          - label: Close ticket
            visibleWhen: { field: status, neq: closed }
            action:
              type: fetch
              method: PATCH
              url: /api/tables/tickets/records/$record.id
              body: { fields: { status: closed } }
          - label: Reopen
            visibleWhen: { field: status, eq: closed }
            action:
              type: fetch
              method: PATCH
              url: /api/tables/tickets/records/$record.id
              body: { fields: { status: open } }
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                                  | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DRAWER-VISIBLE-WHEN-001 | A record field with `visibleWhen` is drawn on a record that meets the condition and is absent from the sheet of one that does not                                                                                                                                                                          | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-002 | A footer action with `visibleWhen` is drawn on a record that meets the condition and absent on one that does not, while an action without one stays drawn                                                                                                                                                  | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-003 | When a footer action changes the record and the sheet stays open, the sheet's fields and actions follow the record's new values without reopening it                                                                                                                                                       | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-004 | Saving a sheet in which a field is hidden by its condition leaves that field's stored value unchanged                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-005 | A `visibleWhen` naming a field the sheet's table does not have is refused at boot, naming the field and the table                                                                                                                                                                                          | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-006 | When the footer action that was pressed hides itself by its own write, focus stays inside the modal sheet (on the sheet, its heading or its Close button), never dropped to the page body                                                                                                                  | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-007 | On a sheet bound to a system detail endpoint, a read-only entry with a dotted `name` reads the nested value, a `visibleWhen` on a dotted field is judged against that nested value, and a footer `navigate` action whose `path` carries a dotted `$record.` reference leaves for the address built from it | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-008 | A footer action whose visibleWhen reads a field the reader may not read is not offered to her, on any record, and she is never sent the field; a reader of the field is offered it where it holds                                                                                                          | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-009 | When two or more footer actions in turn change the field a condition reads while the sheet stays open, after each one the sheet offers exactly the actions that hold on the record as that write left it, without a reload                                                                                 | ✅     |
| APP-PAGES-DRAWER-VISIBLE-WHEN-010 | A footer action that deletes or updates a record through `crud` is offered only to a reader the table lets delete or update, as a page button and the sheet’s own Delete are; a reader it admits keeps it, and an action that writes nothing is offered to both                                            | ✅     |

### Rules

- **The vocabulary is the grid's.** `visibleWhen` is the condition `columns[].actions[].visibleWhen` takes: a `field` of the record and one or more of `eq`, `neq`, `in`, `notIn`, `contains`, `gt`, `lt`, `gte`, `lte`, `isEmpty`, `isNotEmpty`, all of which must hold.
- **Read against the loaded record.** The condition reads the record the sheet loaded, which is also the record its footer actions fire against, not the values being typed into its controls. A footer action that writes the record while the sheet stays open makes the sheet read it again; a save closes the sheet, and reopening reads the record anew.
- **Absent, not disabled.** An unmet condition leaves the entry or the button out of the sheet. A hidden action never fires.
- **Focus is never lost.** When the button that held focus leaves the sheet because its own write turned its condition false, focus moves to the sheet itself — its heading or its Close button — and stays inside it, so a keyboard or screen-reader user keeps their place.
- **Presentation, not permission.** A hidden field keeps its value, and the records API still returns it to a reader allowed to read it. Field read permissions remain the only gate.
- **A write the table refuses is not offered.** A `crud` `delete` or `update` footer action follows the table's `permissions.delete` or `permissions.update`, whatever its `visibleWhen` says: the reader the table refuses is not shown it, and the records API refuses the write anyway (`-010`). A `fetch` action names an address, not a table's right, so it stays its author's to condition.
- **A record page uses `visibility.record`.** On a page bound to a record, each field is a component and `visibility.record` gates it.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts` → `RecordDrawerFieldSchema.visibleWhen`, `RecordDrawerActionSchema.visibleWhen` (both `FieldConditionSchema` by reference)
- **Matcher**: `src/domain/models/app/tables/condition-operators.ts` → `satisfiesFieldCondition`, shared with the grid's action items, `button` fields and `visibility.record`
- **Boot check**: `src/domain/models/app/pages/components/component-field-references.ts` → the `sheet` paths
- **E2E Spec**: `specs/pages/overlays/record-drawer-visible-when.spec.ts`
- **Decision**: DEC-628

## Regression Tests

| Spec ID                                    | Workflow                                                                                                              | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-DRAWER-VISIBLE-WHEN-REGRESSION` | A support agent closes an open ticket from its sheet and the sheet turns to the closed ticket's resolution and Reopen | `[x]`  |

---

## Coverage Summary

| User Story                                   | Title                      | Spec Count        | Status   |
| -------------------------------------------- | -------------------------- | ----------------- | -------- |
| US-PAGES-OVERLAYS-RECORD-DRAWER-VISIBLE-WHEN | Record Drawer Visible When | 10 + 1 regression | Complete |
