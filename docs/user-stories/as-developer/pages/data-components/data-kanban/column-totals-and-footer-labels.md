# Data Kanban — Column Totals and Footer Labels

> **Feature Area**: Pages - Kanban Board Component (column header, card footer)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` (`kanbanGroupBy.aggregate`, `KanbanCardFooterItemSchema.label`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/column-totals-and-footer-labels.spec.ts`

---

## Overview

A funding or sales pipeline drawn as a `kanban` needs to say what each stage is worth and what each value on a card is. A column header names its value and counts its cards; `kanbanGroupBy.aggregate` adds one figure per column, in the vocabulary of a grid summary. A card footer item formats one field; an optional `label` says which value it is, so a card with an amount and two dates reads which date is which without losing the footer's formatting.

The shapes are the conservative ones: one `aggregate` object rather than a list, and one plain `label` string per footer item.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-TOTALS-AND-FOOTER-LABELS: Read what a pipeline is worth

**As a** developer,
**I want to** total a money field per column and label a card's footer items,
**so that** a reader sees what each stage is worth and what each value on a card is.

### Configuration

```yaml
type: kanban
dataSource: { table: deals }
kanbanGroupBy:
  field: stage
  aggregate: { field: amount, function: sum }
card:
  children: [{ type: text, element: h3, content: $record.title }]
  footer:
    - { field: amount, format: currency, label: Amount }
    - { field: company, format: text }
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                              | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-KANBAN-PIPELINE-MONEY-001        | `kanbanGroupBy.aggregate: { field, function }` sums a currency field per column and prints each column's total in its header, in the field's own format (`€15,600.00`) | ✅     |
| APP-KANBAN-PIPELINE-MONEY-002        | A `card.footer` item with a `label` prints it before its formatted value (`Amount: €48,500.00`), while an item without one prints the value alone                      | ✅     |
| APP-KANBAN-PIPELINE-MONEY-REGRESSION | A sales lead reads what each stage is worth and what each amount on a card is                                                                                          | ✅     |

### Limits

- `aggregate` is one figure per column, not a list.
- A total follows a card once it is dropped, not while it is dragged.

### Implementation References

- **Column header**: `src/presentation/islands/kanban/kanban-column.tsx`
- **Island props**: `src/presentation/render/registry/island-data-components.tsx`
