# Data Binding — Live Refresh Scope

> **Feature Area**: Pages - Data binding (what follows its table, and what it costs)
> **Schema**: none: a component bound to a table follows it for every signed-in reader ([removed keys](../../data-loading/removed-keys.md))
> **E2E Specs**: `specs/pages/data-components/data-binding/live-refresh-scope.spec.ts`

---

## Overview

The list, the board, the KPI, the chart and the grid follow their table for every signed-in reader (one story each). This story answers two questions for all of them.

**What it costs.** Each signed-in person may hold ten connections at once. A page holds one, whatever the number of its components and of the tables they read, so a dashboard of six components stays open in several tabs.

**What the server draws.** A `container` with a `dataSource`, and a `list` whose rows come from `children` rather than `listDisplay.itemTemplate`, are drawn by the server, and are refreshed with the regions the server draws ([row events](../../data-loading/row-events.md)). `refreshMode` on them is refused, as it is on every data source.

**What stays.** A grid bound to one of its table's views does not refresh on its own (`APP-PAGES-DATATABLE-VIEWBIND-002`, [view-binding](../data-table.md)).

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-LIVE-REFRESH-SCOPE: Live refresh scope

**As a** developer building a live dashboard,
**I want to** have every component of a page share its connection, and be told when I ask a server-drawn block to refresh,
**so that** a busy page stays inside the per-person connection budget, and no key validates and does nothing.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                          | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LIVE-REFRESH-SCOPE-001        | Realtime components over the same table share one subscription per page — a KPI, a chart, a board, a list and a grid — and one change reaches each of them                                         | ✅     |
| APP-LIVE-REFRESH-SCOPE-002        | `sovrium validate` refuses `refreshMode` on rows the server draws — a container with a data source, a list without an item template — and names `listDisplay.itemTemplate` as the live alternative | ✅     |
| APP-LIVE-REFRESH-SCOPE-003        | A record created after the server drew the page and before the page followed its table is shown by every realtime component over that table, a list of plain values included                       | ✅     |
| APP-LIVE-REFRESH-SCOPE-REGRESSION | A sales dashboard follows its pipeline on one subscription per table, and a config asking a server-drawn block to refresh is refused                                                               | ✅     |

### Implementation References

- **Sharing**: `src/presentation/islands/hooks/use-realtime-subscription.ts` reads the state of the page's one connection; each component registers its own `onChange`. The page's islands share one query cache (`src/presentation/islands/runtime/query-client.ts`), so a component's re-read after a change is shared too when two components ask the same question
- **Refusal**: `src/domain/models/app/pages/components/data-source-removed-keys.ts`. `isListIslandMode` (`src/presentation/render/registry/list-island-mode.ts`) decides which lists the server draws

- Decision: DEC-317
