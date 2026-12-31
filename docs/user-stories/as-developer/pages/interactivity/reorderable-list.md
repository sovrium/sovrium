# Reorderable List

> **Feature Area**: Pages - Interactivity Components
> **Schema**: `src/domain/models/app/pages/components/index.ts#reorderable-list`
> **E2E Specs**: `specs/pages/interactivity/`

---

## Overview

The reorderable list component renders a sortable list of items that users can rearrange via drag-and-drop. Each item displays a drag handle, and the list triggers an `onReorder` action with the new item order after a drag operation completes. This component is built on `@dnd-kit` and follows the same headless, accessible architecture used throughout Sovrium.

### Component Types Covered

| Component        | Schema Type        | Purpose                                            |
| ---------------- | ------------------ | -------------------------------------------------- |
| Reorderable List | `reorderable-list` | Drag-and-drop sortable list with reorder callbacks |

---

## US-PAGES-INTERACTIVITY-REORDERABLE-LIST: Drag-to-Reorder List

**As a** developer,
**I want to** add a reorderable list component to a page,
**so that** users can rearrange items by dragging them to new positions and the application is notified of the new order.

### Configuration

```yaml
pages:
  - name: task-board
    path: /tasks
    components:
      - type: reorderable-list
        props:
          id: priority-tasks
          aria-label: Task priority list
        reorderable: true
        onReorder:
          type: toast
          message: Order saved
          variant: success
        children:
          - type: item
            props:
              id: task-1
            content: Review pull requests
          - type: item
            props:
              id: task-2
            content: Update documentation
          - type: item
            props:
              id: task-3
            content: Fix login bug
          - type: item
            props:
              id: task-4
            content: Deploy to staging
```

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                      | Status |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-REORDERLIST-001 | `type: 'reorderable-list'` renders list with drag handles                                                                      | ✅     |
| APP-PAGES-REORDERLIST-002 | Items have drag handle elements for reordering                                                                                 | ✅     |
| APP-PAGES-REORDERLIST-003 | Keyboard reorder moves items and triggers onReorder action                                                                     | ✅     |
| APP-PAGES-REORDERLIST-004 | Each row is an outlined item with a grip handle, the rows stand apart, and a row picked up for moving paints the muted surface | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Item, Button

`reorderable-list` keeps its list, its rows and its keyboard, and draws its rows as shadcn/ui Items (`-004`). The list is named `reorderable-list` and stacks its rows apart from each other. Each row is an Item (`item`, variant `outline`, size `sm`) whose text sits in `item-content`. The handle is `reorderable-list-handle`: a ghost icon button drawing a vertical grip glyph, which keeps `data-drag-handle`, its `button` role and its "Drag to reorder" name. A row picked up for moving (Space on its handle, or a drag) is marked `data-reorder-active` and paints the muted surface with the focus ring around it. Space picks a row up and drops it, and the arrow keys move it.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#reorderable-list`
- **Library**: `@dnd-kit/core`, `@dnd-kit/sortable` — drag-and-drop primitives

---

## Regression Tests

| Spec ID                            | Workflow                                         | Status |
| ---------------------------------- | ------------------------------------------------ | ------ |
| `APP-PAGES-REORDERLIST-REGRESSION` | Reorderable list renders items with drag handles | `[ ]`  |

---

## Coverage Summary

| User Story                              | Title                | Spec Count           | Status   |
| --------------------------------------- | -------------------- | -------------------- | -------- |
| US-PAGES-INTERACTIVITY-REORDERABLE-LIST | Drag-to-Reorder List | 4                    | Complete |
| **Total**                               |                      | **4 + 1 regression** |          |
