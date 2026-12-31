# Data Kanban — Infinite Scroll

> **Feature Area**: Pages - Kanban Component (paging by scroll)
> **Schema**: `src/domain/models/app/pages/components/data-source.ts` (`PaginationStyleSchema`, `DataSourceSchema.pagination`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/infinite-scroll.spec.ts`

---

## Overview

A board over a long table draws its first page of cards and reveals the next ones as the reader scrolls: `dataSource.pagination` with `style: infinite`, the same infinite-scroll part the grid, the gallery and the list use — a sentinel after the last item driving the offset continuation `loadMore` uses.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-INFINITE-SCROLL: Infinite scroll on a board

**As a** developer building a board over a long table,
**I want to** the board to load its cards a page at a time as the reader scrolls,
**so that** a long sprint or pipeline opens fast and every card stays reachable.

The board pages as ONE continuation, not one per column: each page of records, in the sort the board declares, lands in the columns its group values name, as the reader scrolls to the end of the board. A focusable Load more control stays for a reader without a pointer and disappears with the last page, and a polite status announces how many cards are loaded.

### Configuration

```yaml
type: kanban
dataSource:
  table: sprint_tasks
  sort: [{ field: title, direction: asc }]
  pagination: { pageSize: 12, style: infinite }
kanbanGroupBy: { field: status }
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                          | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-KANBAN-INFINITE-SCROLL-001        | A board whose `dataSource.pagination.style` is `infinite` loads the next page of cards into the columns their group values name as the reader scrolls to the end of the board, keeps a Load more control for the keyboard, and announces how many cards are loaded | ✅     |
| APP-KANBAN-INFINITE-SCROLL-REGRESSION | A team lead scrolls a long sprint board page by page                                                                                                                                                                                                               | ✅     |

The next page is asked for only once the reader has scrolled, so a first page that already fits on screen stays as it is, its Load more control reaching the rest; the spec reads the board through a short viewport so its scroll is real.

### Implementation References

- **Island**: `src/presentation/islands/kanban/use-board-window.ts` — under `style: infinite` the board draws its first `pageSize` cards in its sort and one page more each time its end scrolls into view, placing each card by its group value; the end marker, the Load more control and the count are the shared `src/presentation/islands/parts/infinite-load-more.tsx`. The board still reads its records in one request and reveals them a page at a time
