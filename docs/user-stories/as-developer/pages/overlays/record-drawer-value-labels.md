# Record Drawer Value Labels

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-value-labels.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A record sheet says a stored value in the same words as the grid it opened from. A grid column renames stored values with `valueLabels` — `done` reads "processed" — and a `recordFields` entry takes the same key, with the same shape and the same rules, so the sheet opened on a row reads as the row's cell does. The map changes what a reader reads, never what is stored, saved or answered by the API.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-VALUE-LABELS: Record Drawer Value Labels

**As a** developer configuring a record sheet,
**I want to** rename the stored values an entry prints, the way I rename them in a grid column,
**so that** a reader sees one word for one state whether they look at the row or at the sheet it opens.

### Configuration

```yaml
pages:
  - name: orders
    path: /orders
    components:
      - type: table
        dataSource: { table: orders }
        columns:
          - { field: reference }
          - { field: fulfilment, valueLabels: { done: Shipped, picking: Being packed } }
        onRowClick: { action: openSheet, component: order }
      - type: sheet
        id: order
        canEdit: false
        dataSource: { table: orders }
        recordFields:
          - { name: reference, type: single-line-text }
          - name: fulfilment
            type: single-line-text
            valueLabels: { done: Shipped, picking: Being packed }
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                   | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DRAWER-VALUE-LABELS-001 | A read-only entry with `valueLabels` prints the label for the record's stored value, as the grid cell of the same row does, and not the stored value                        | ✅     |
| APP-PAGES-DRAWER-VALUE-LABELS-002 | A stored value the map leaves out prints as stored                                                                                                                          | ✅     |
| APP-PAGES-DRAWER-VALUE-LABELS-003 | On an option field, a renamed value is drawn in the option's chip with the option's colour, and a value the map leaves out keeps the option's own label                     | ✅     |
| APP-PAGES-DRAWER-VALUE-LABELS-004 | On an editable sheet the entry's control holds the stored value, saving the sheet stores the stored value and never the label, and the records API answers the stored value | ✅     |

### Rules

- **The vocabulary is the grid's.** `valueLabels` is the key a grid column takes: stored value → the words printed for it. A value is matched by its text, so `false`, `true` and `42` match the keys `"false"`, `"true"` and `"42"`. A `$t:` key may stand for the words, as on a grid column.
- **Unmapped means as stored.** A value the map does not name is printed as the record holds it; on an option field it keeps the option's own label.
- **Option fields keep their chip.** A renamed `single-select` or `status` value is still drawn as its option's chip, in its colour; only the words change.
- **Reading, not data.** An editable control shows and edits the stored value. A save, an export and every API answer keep the stored value.
- **System sources included.** The key is most useful on a `dataSource.system` sheet, whose endpoint answers a raw value and has no field schema to borrow a label from.
- **The row expansion reads it too.** A `table`'s row expansion shows the same field list as the sheet, through the same schema, and renames its values the same way.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts` → `RecordDrawerFieldSchema.valueLabels`
- **Shared shape**: `src/domain/models/app/pages/components/shared-schemas.ts` → `ValueLabelsSchema`, also behind `columns[].valueLabels`
- **Grid counterpart**: `src/presentation/islands/data-table/value-label-options.ts` → `withValueLabelOptions`
- **E2E Spec**: `specs/pages/overlays/record-drawer-value-labels.spec.ts`
- **Decision**: DEC-629

## Regression Tests

| Spec ID                                    | Workflow                                                                                                                                    | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-DRAWER-VALUE-LABELS-REGRESSION` | A shop assistant opens a shipped order from the grid and reads "Shipped" in its sheet, then corrects its note and the order is still `done` | `[x]`  |

---

## Coverage Summary

| User Story                                   | Title                      | Spec Count       | Status   |
| -------------------------------------------- | -------------------------- | ---------------- | -------- |
| US-PAGES-OVERLAYS-RECORD-DRAWER-VALUE-LABELS | Record Drawer Value Labels | 4 + 1 regression | Complete |
