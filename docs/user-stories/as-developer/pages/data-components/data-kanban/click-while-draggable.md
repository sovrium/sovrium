# Data Kanban — A Mouse Click on a Draggable Card Opens It

> **Feature Area**: Pages - Kanban Board Component (card click with dragging on)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` (`KanbanCardSchema.onClick`, `KanbanDragSchema`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/click-while-draggable.spec.ts`

---

## Overview

A board whose cards both move between columns and open a record (`card.onClick`) has two gestures on one surface: a press that travels is a drag, a press that does not is a click.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CLICK-WHILE-DRAGGABLE: Click a card on a board that drags

**As a** developer,
**I want to** turn dragging on for a board whose cards also open their record,
**so that** a reader can still open a card with the mouse, and moves it only when the press actually travels.

### Configuration

```yaml
- type: kanban
  dataSource: { table: tasks }
  kanbanGroupBy: { field: status }
  drag:
    persistAction: { type: crud, operation: update, table: tasks }
  card:
    onClick: { type: navigate, path: /tasks/$record.id }
    children:
      - { type: text, content: $record.title }
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                        | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-KANBAN-055              | On a board with dragging on, a mouse click on a card that does not move runs the card's `onClick`, and a press that travels still drags the card | ✅     |
| APP-PAGES-KANBAN-CLICK-REGRESSION | A reader opens a request from its card and moves another one on the same board                                                                   | ✅     |

### Implementation Notes

- A press that does not travel past a few pixels is a click and runs `card.onClick`; only a real movement starts a drag, and a drag that ends opens nothing.
- Enter on a focused card opens it, and the touch sensor keeps its own delay.

### Implementation References

- **Sensors**: `src/presentation/islands/kanban/use-kanban-sensors.ts` (the mouse sensor's activation distance)
- **E2E Spec**: `specs/pages/data-components/data-kanban/click-while-draggable.spec.ts`

---

## Coverage Summary

| User Story                                                 | Title                              | Spec Count       | Status   |
| ---------------------------------------------------------- | ---------------------------------- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-KANBAN-CLICK-WHILE-DRAGGABLE | Click a card on a board that drags | 1 + 1 regression | Complete |
