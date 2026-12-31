# Data Kanban — Column Sizing

> **Feature Area**: Pages - Kanban Board Component (column widths)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` (`KanbanGroupBySchema.columnSizing`, `.columnWidths`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/column-sizing.spec.ts`

---

## Overview

By default a board's columns all take the same fixed width and the board scrolls sideways. That suits a board with many columns, and not a five-stage pipeline on a desktop. `columnSizing: fill` shares the board's width from `md` up; `columnWidths` gives named columns a fixed `px`/`rem` width from `md` up. Below `md` nothing changes. A filling column never shrinks below a readable 12rem: on a board too narrow for that (a tablet beside a sidebar), the board scrolls sideways and casts the same end-edge shadow a wide data grid does, until it is scrolled to the end.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLUMN-SIZING: Size a board's columns

**As a** developer,
**I want to** let a board's columns share its width and give its closing columns a narrow fixed width,
**so that** a pipeline fits a desktop screen without a scrollbar and without a selector keyed on column markup.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                          | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-KANBAN-COLUMN-SIZING-001        | With `columnSizing: fill`, six columns share a desktop board evenly and none runs past its right edge                                                                                                              | ✅     |
| APP-KANBAN-COLUMN-SIZING-002        | A column named in `columnWidths` keeps exactly that width from `md` up, and the other columns share the rest                                                                                                       | ✅     |
| APP-KANBAN-COLUMN-SIZING-003        | Below `md` every column keeps the fixed width whatever is declared, and the board scrolls sideways                                                                                                                 | ✅     |
| APP-KANBAN-COLUMN-SIZING-004        | On a board too narrow for its filling columns, each column keeps a readable 12rem and the board scrolls sideways instead of the page                                                                               | ✅     |
| APP-KANBAN-COLUMN-SIZING-005        | A board whose columns run past its right edge shows the end-edge shadow until it is scrolled to the end; a board that fits never shows it                                                                          | ✅     |
| APP-KANBAN-COLUMN-SIZING-006        | With `columnSizing: fill`, a column named in `kanbanGroupBy.collapsed` takes the width of its heading while it is folded, the open columns share the rest, and once expanded it takes an open column's share again | ✅     |
| APP-KANBAN-COLUMN-SIZING-007        | Below `md` (a 390px phone) a column named in `kanbanGroupBy.collapsed` takes the width of its heading, its heading whole, while the open columns keep their fixed phone width                                      | ✅     |
| APP-KANBAN-COLUMN-SIZING-008        | On a board that scrolls sideways, a card held over the middle of an open column that shows whole lands in it; one held at the board's edge scrolls the next column into view, and can be dropped there             | ✅     |
| APP-KANBAN-COLUMN-SIZING-REGRESSION | A pipeline fills a desktop board with narrow closing columns and keeps fixed columns on a phone                                                                                                                    | ✅     |

### A folded column under `fill` (`-006`)

Under `columnSizing: fill`, a folded column takes the width of its heading (its value, its count and its disclosure control), the open columns share what it gives up, and once expanded it takes an open column's share again. A column also named in `columnWidths` keeps that width in both states, because the author wrote it. On a board with fixed columns every column keeps its 18rem and the board scrolls.

### Carrying a card across a board that scrolls (`-008`)

A dragged card scrolls the board only from a strip along each side edge: about 64 px wide, and never more than a fifth of the board. That is less than half the narrowest filling column, so a card held over the middle of an open column that shows whole stays over it for as long as the person holds it there, and it is wide enough for a finger on a phone. On a column narrower than two strips, one that is folded or that `columnWidths` makes that narrow, the strip can reach past the middle: when it is the last column to show whole, a card held over it scrolls the board. A card held in the strip brings the next column into view, where it can be dropped. The board is measured as each drag starts, so the strip is right again at the first drag after a phone is turned or a window is resized.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` (`KanbanGroupBySchema.columnSizing`, `.columnWidths`)
- **Island**: `src/presentation/islands/kanban/` — the column flex basis from `md` up
