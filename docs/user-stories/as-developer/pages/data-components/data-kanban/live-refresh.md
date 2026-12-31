# Data Kanban — Live Refresh

> **Feature Area**: Pages - Kanban Component (live refresh)
> **Schema**: none: a component bound to a table follows it for every signed-in reader ([removed keys](../../data-loading/removed-keys.md))
> **E2E Specs**: `specs/pages/data-components/data-kanban/live-refresh.spec.ts`

---

## Overview

A board follows its table for every signed-in reader, with no key, so a card someone else moved changes column without a reload.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-LIVE-REFRESH: Live refresh

**As a** developer building a pipeline board shared by a team,
**I want to** have the board follow its table,
**so that** a card moved by a colleague, an automation or another tab moves on everyone's screen.

### Configuration

```yaml
type: kanban
dataSource: { table: deals }
kanbanGroupBy: { field: stage }
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                      | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-KANBAN-LIVE-REFRESH-001        | A realtime board subscribes to its table and moves a card another user moved, without a reload | ✅     |
| APP-KANBAN-LIVE-REFRESH-REGRESSION | A pipeline board follows cards moved by others, live or on its polling interval                | ✅     |

### Implementation References

- **Island**: `src/presentation/islands/kanban/use-kanban-records.ts` — the page's one connection, through the hooks the grid uses (see [data-list/live-refresh.md](../data-list/live-refresh.md)). A refresh that lands while the reader is dragging a card must not move that card under her pointer: the board applies it once the drop settles (`src/presentation/islands/kanban/use-settled-drop.ts`)
- **Sharing**: one connection per page — see [live-refresh-scope.md](../data-binding/live-refresh-scope.md)
- Decision: DEC-317
