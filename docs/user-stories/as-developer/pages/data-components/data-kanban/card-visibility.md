# Data Kanban — A Card Child Honours Its Record Gate

> **Feature Area**: Pages - Kanban Board Component (card children)
> **Schema**: `src/domain/models/app/pages/components/visibility.ts` (`VisibilitySchema.record`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/card-visibility.spec.ts`

---

## Overview

A card's `children` are record components bound to the card's record, so a `visibility.record` gate on one of them reads that record, as it does on a `list` row child.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CARD-VISIBILITY: A card child honours its record gate

**As a** developer,
**I want to** gate a card child on its card's record with `visibility.record`,
**so that** a chip or a line appears only on the cards it is true of, exactly as it does in a list.

### Configuration

```yaml
pages:
  - name: triage
    path: /triage
    components:
      - type: kanban
        dataSource: { table: tasks }
        kanbanGroupBy: { field: status }
        card:
          children:
            - { type: text, element: h3, content: $record.title }
            - type: badge
              content: Priority
              visibility: { record: { field: flag, eq: hot } }
            - type: badge
              content: Escalated
              visibility: { record: { field: title, contains: urgent } }
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                   | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KANBAN-057                | A `card.children` entry gated by `visibility.record` is drawn only on the cards whose record matches, and an ungated child on every card                    | ✅     |
| APP-PAGES-KANBAN-058                | Each `visibility.record` operator (`eq`, `neq`, `in`, `notIn`, `contains`) shows or hides a card child exactly as it does a `list` row child                | ✅     |
| APP-PAGES-KANBAN-059                | A card child's gate is read again from the record when the card is moved to another column or its record changes                                            | ✅     |
| APP-PAGES-KANBAN-CARD-CONTAINER-001 | A `container` among a card's children is drawn with its children bound to the card's record, and its own `visibility.record` shows or hides the whole group | ✅     |

### Implementation Notes

- The gate uses the same operators and the same matcher as a `list` row child and a gallery card child, so the three cannot drift.
- `visibility.when` and `roles` on card children, the card `footer`, and the same gate on calendar or timeline items are outside this story.

### Implementation References

- **E2E Spec**: `specs/pages/data-components/data-kanban/card-visibility.spec.ts`

---

## Coverage Summary

| User Story                                           | Title                                | Spec Count | Status   |
| ---------------------------------------------------- | ------------------------------------ | ---------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CARD-VISIBILITY | A card child honours its record gate | 4          | Complete |
