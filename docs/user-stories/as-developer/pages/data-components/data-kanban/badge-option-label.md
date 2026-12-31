# Data Kanban — A Card Badge Reads the Option Label

> **Feature Area**: Pages - Kanban Board Component (card footer badge)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` (`KanbanCardSchema.footer`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/badge-option-label.spec.ts`

---

## Overview

A select option can store a code and declare a `label` for people. A badge is one rendering whatever the surface, so a `format: badge` card footer reads the label, as the column headers do, and wears the colour the grid cell wears for the same value.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-BADGE-OPTION-LABEL: A card badge reads the option label

**As a** developer,
**I want to** show a labelled select option as a badge in a card footer,
**so that** a reader sees the words the option declares, in its colour, exactly as the grid shows them.

### Configuration

```yaml
tables:
  - name: tickets
    fields:
      - name: priority
        type: single-select
        options:
          - { value: p1_blocking, label: 1 - Problème bloquant, color: '#DC2626' }
          - { value: p2_non_blocking, label: 2 - Problème non bloquant, color: '#D97706' }
pages:
  - name: board
    path: /support
    components:
      - type: kanban
        dataSource: { table: tickets }
        kanbanGroupBy: { field: status }
        card:
          footer:
            - { field: priority, format: badge }
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                    | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KANBAN-056                    | A `format: badge` footer on a `single-select` reads the option's `label` in the option's colour, as the grid cell for the same value does, and never prints the stored value | ✅     |
| APP-PAGES-KANBAN-BADGE-LABEL-REGRESSION | A support lead reads her tickets' priorities in words on the board                                                                                                           | ✅     |

### Implementation Notes

- The badge wears the same fill, ink and edge as the grid cell for that value; an option without a colour stays the neutral chip.
- The stored value is what the board writes back on a move and what filters compare; only the drawing reads the label.

### Implementation References

- **E2E Spec**: `specs/pages/data-components/data-kanban/badge-option-label.spec.ts`

---

## Coverage Summary

| User Story                                              | Title                               | Spec Count       | Status   |
| ------------------------------------------------------- | ----------------------------------- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-KANBAN-BADGE-OPTION-LABEL | A card badge reads the option label | 1 + 1 regression | Complete |
