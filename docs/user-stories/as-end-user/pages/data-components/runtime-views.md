# Runtime Views

> **Feature Area**: End-User Runtime - Transient Narrowing
> **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` (column-header sorting); narrowing is composed on the page — `src/domain/models/app/pages/components/data-source-publishers.ts`
> **API Routes**: none of its own — runtime filters and sorts ride `GET /api/tables/:tableId/records` (or `/views/:viewId/records` for a view-bound component)
> **E2E Specs**: `specs/pages/data-components/runtime-views.spec.ts`
> **Decision**: DEC-268 (views are config declared on the table)

---

## Overview

End users of Sovrium-built applications can narrow what a data component shows them at runtime: search, add filters, sort by a column. Search and filters are **transient**: they last for the visit, are stored nowhere — neither on the server nor in the browser — and a reload shows the component as configured. A grid's header sort is part of the reader's arrangement: a signed-in reader finds it again on her next visit (`US-PAGES-DATA-COMPONENTS-VIEW-STATE`), while a visitor without an account keeps it for the visit only.

A grid draws no search or filter control of its own. Searching and filtering are page controls — a `search-input`, a facet `select`, a `filter-bar` — publishing on a channel the grid subscribes to, and their end-user behaviour is specified with them: the filter bar in `as-developer/design-system/component-types/data/filter-bar.md`, the composed toolbar in `as-developer/pages/data-components/data-table.md` (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-COMPOSED-TOOLBAR`). Sorting by a column header is the runtime view of the grid itself.

**Key Principle**: a way of looking at a table that should last for every reader — a filter, a sort, a grouping, a set of visible fields — is configuration declared on the table (`tables[].views`), never a feature of a page component. A reader never saves a filter. Every data component binds either to one of the table's views or directly to the table (`US-PAGES-DATA-COMPONENTS-DATA-BINDING-VIEW-OR-TABLE`). A reader's own arrangement of a grid (its columns, widths, row height, grouping, sort and page size) is kept, with no configuration (DEC-1623): `US-PAGES-DATA-COMPONENTS-VIEW-STATE`.

---

## US-PAGES-DATA-COMPONENTS-RUNTIME-VIEWS: Runtime Sort Configuration

**As a** end user,
**I want to** sort a table by a column at runtime,
**so that** I can see records in my preferred order.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                     | Status |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-RUNTIME-VIEWS-008 | Clicking a column header toggles sort direction (unsorted -> ascending -> descending -> unsorted)                             | ✅     |
| APP-RUNTIME-VIEWS-010 | Column headers display an arrow icon indicating the active sort direction                                                     | ✅     |
| APP-RUNTIME-VIEWS-011 | A sort a visitor without an account picks lasts for the visit only: a reload shows the configured order and nothing is stored | ✅     |

### Implementation References

- **Reuses**: `ViewSortSchema` from `src/domain/models/app/tables/` (same sort definitions as developer views)
- **Header**: every bound column header sorts on a click; there is no sort panel
- **API**: Sort is sent via `?sort=field:direction` to `GET /api/tables/:tableId/records`

---

## Regression Tests

| Spec ID                             | Workflow                                         | Status |
| ----------------------------------- | ------------------------------------------------ | ------ |
| `APP-RUNTIME-VIEWS-SORT-REGRESSION` | End user sorts by header, and a reload resets it | ✅     |

---

## Coverage Summary

| User Story                             | Title               | Spec Count           | Status |
| -------------------------------------- | ------------------- | -------------------- | ------ |
| US-PAGES-DATA-COMPONENTS-RUNTIME-VIEWS | Runtime Sort Config | 3                    | [x]    |
| **Total**                              |                     | **3 + 1 regression** |        |
