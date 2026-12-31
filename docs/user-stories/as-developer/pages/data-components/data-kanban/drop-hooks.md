# Data Kanban — Drop Hooks

> **Feature Area**: Pages - Kanban Board Component (actions after a drop)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` (`KanbanDragSchema.onDrop`, `KanbanDropHookSchema`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/drop-hooks.spec.ts`

---

## Overview

Dragging a card saves its new column at once. Some moves need a value from the person at that moment: the amount when a deal is won, the reason when it is lost. Sovrium keeps the move a single save and lets the author name, per column, what opens or fills once it is saved.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-DROP-HOOKS: Ask for a value when a card lands in a column

**As a** developer,
**I want to** run an action after a card dropped into a given column has been saved,
**so that** a pipeline can ask for the amount when a deal is won, or the reason when it is lost, at the moment the person moves the card.

Decision: DEC-323.

### Configuration

```yaml
components:
  - type: kanban
    dataSource: { table: deals }
    kanbanGroupBy: { field: stage }
    drag:
      onDrop:
        - when: { value: Won }
          action: { action: openSheet, component: deal-won }
        - when: { value: Lost }
          action: { type: fill, target: loss-note, field: deal, value: $record.title }
  - type: sheet
    id: deal-won
    props: { title: Deal won }
    children:
      - type: form
        dataSource: { table: deals, mode: single, param: id }
```

The hook runs **after** the move is saved, with the moved card as `$record`. `openSheet` opens the named sheet on that record, exactly as a card click does; `fill` writes one of its values into a form control on the page. A drop into a column no hook names runs nothing extra, and a move that fails to save runs no hook. A prompt shown before the save, whose cancel puts the card back, is not part of this story.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                               | Status |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KANBAN-047                   | A drawer a drop hook names is closed until a drop opens it; a card dropped into a column whose hook is `openSheet` is saved, then opens that drawer on the moved record | ✅     |
| APP-PAGES-KANBAN-048                   | A card dropped into a column whose hook is `fill` is saved, then writes a value of the moved record into the targeted form field                                        | ✅     |
| APP-PAGES-KANBAN-049                   | A card dropped into a column no hook names is saved and runs nothing else                                                                                               | ✅     |
| APP-PAGES-KANBAN-050                   | A move that fails to save runs no hook                                                                                                                                  | ✅     |
| APP-PAGES-KANBAN-DROP-HOOKS-REGRESSION | A seller closes deals and the board asks for the amount or the reason                                                                                                   | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                         | Spec file                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------ |
| APP-PAGES-KANBAN-047 .. -050 + -DROP-HOOKS-REGRESSION | `specs/pages/data-components/data-kanban/drop-hooks.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` → `KanbanDropHookSchema`, `KanbanDragSchema.onDrop`
- **Drop handler**: `src/presentation/islands/kanban/build-drag-handler.ts`, `persist-drop.ts` — run the matching hook once the save answers OK
- **Card drawer opening**: `openCardDrawer` in `src/presentation/islands/runtime/card-click.ts`
- **Drawer targets**: `src/presentation/render/resolve/open-drawer-dispatch-resolver.ts` collects the drawers row clicks, card clicks and drop hooks open, so they start closed
