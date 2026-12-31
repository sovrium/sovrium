# Data Kanban — The Board's Own Search Box

> **Feature Area**: Pages - Kanban Board Component (search)
> **Schema**: `src/domain/models/app/pages/components/component-types/content/search-input.ts` (`publishes`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/search.spec.ts`

---

## Overview

A board has no search box of its own: a `search-input` on the page publishes the words on the channel the board subscribes to, and the board asks the records endpoint for the matching rows. A filter bar narrows by a value; the search box finds a request by its words.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SEARCH: Search the cards of a board

**As a** developer,
**I want to** put a search box above a board, on the channel the board subscribes to,
**so that** a reader finds a card by its words without leaving the board, each match staying in its column.

### Configuration

```yaml
- type: search-input
  placeholder: Search tickets
  publishes: { bindTo: tickets-search, param: q }
- type: kanban
  dataSource: { table: tickets, bindTo: tickets-search, sharedFilter: {} }
  kanbanGroupBy: { field: stage }
  card:
    children:
      - { type: single-line-text, element: h4, content: $record.title }
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                       | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KANBAN-054               | A board subscribed to a search box's channel keeps only the matching cards in their columns as the reader types | ✅     |
| APP-PAGES-KANBAN-SEARCH-REGRESSION | A support lead finds the invoice tickets on her board                                                           | ✅     |

### Implementation Notes

- The box is a `search-input` on the page: a `searchbox` named by its placeholder, applying a typed query 250 ms after the last keystroke, publishing `q` on the board's channel. The board asks the records endpoint for the matches, so a board that loads its cards page by page still finds a card not loaded yet, and the reader's own read rules still apply.
- A board subscribed to a filter bar's channel combines the two: the search narrows within what the bar keeps.

### Implementation References

- **Control**: `src/domain/models/app/pages/components/component-types/content/search-input.ts` → `publishes`
- **E2E Spec**: `specs/pages/data-components/data-kanban/search.spec.ts`

---

## Coverage Summary

| User Story                                  | Title                       | Spec Count       | Status   |
| ------------------------------------------- | --------------------------- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SEARCH | Search the cards of a board | 1 + 1 regression | Complete |
