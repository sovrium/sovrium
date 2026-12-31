# TanStack Table - Headless Table Library

## Overview

**Package**: `@tanstack/react-table`
**Version**: 9.3.1 (exact pin — house style for every `@tanstack/*` package)
**Runtime dependency added by v9**: `@tanstack/react-store` (+ `@tanstack/store`), both `0.11.1`
**Module format**: **ESM only** — v9 dropped the CJS build entirely
**Peer requirement**: `react >= 18`
**Purpose**: Framework-agnostic headless table library — state and logic only, no markup, no styles
**Full Reference**: https://tanstack.com/table/latest
**v8 → v9 migration guide**: https://tanstack.com/table/latest/docs/guide/migrating-to-v9

> **This document describes v9, and it is now the only TanStack Table document
> here.** A 22-file `docs/infrastructure/ui/tanstack-table/` split still carried
> **v8** snippets against a v9 pin, with nothing linking to it; it was deleted on
> 2026-09-03 rather than mechanically updated. Deferring the fence update was the
> wrong call — a v8 sub-document flagged "this page wins" is still the first thing
> a search turns up.

## Why TanStack Table for Sovrium

- **Headless**: no imposed markup or styles — composes with Tailwind exactly like this stack's other headless libraries (`@dnd-kit`, CodeMirror)
- **TypeScript-first**: full inference across columns, rows and state
- **Explicit feature registry (v9)**: only the capabilities the grid declares are bundled, which matters because the whole data grid ships to the browser
- **React 19 compatible**
- **Lazy-loaded**: the data grid lives behind `import()` in `island-registry.ts`, so none of this weight sits in the eager island closure

## What changed in v9 — the parts that bite

v9 is a large API change, not a version bump. The five that matter here:

| #   | v8                                                      | v9                                                                                                                                                                     |
| --- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `useReactTable(options)` — every feature always present | `useTable(options)` plus an explicit `features:` registry built with `tableFeatures({...})`                                                                            |
| 2   | `getCoreRowModel()` passed in options                   | Core row model is **automatic**; the others are `createFilteredRowModel()` / `createSortedRowModel()` / `createPaginatedRowModel()`, passed **inside** `tableFeatures` |
| 3   | `table.getState()`                                      | `table.state` (React wrapper) or `table.atoms.<slice>.get()` (core instance) — `getState()` is **removed**                                                             |
| 4   | `ColumnDef<TData>`, `Row<TData>`, …                     | `TFeatures` is the **first** generic on every container type: `ColumnDef<TFeatures, TData>`                                                                            |
| 5   | CJS + ESM                                               | **ESM only**                                                                                                                                                           |

### Renames that typecheck loudly

These fail compilation, so they are safe to hit — but the third is **missing from
the upstream migration guide**, which is why it is written down here:

| v8                             | v9                          |
| ------------------------------ | --------------------------- |
| `sortingFn`                    | `sortFn`                    |
| state slice `columnSizingInfo` | `columnResizing`            |
| **`VisibilityState`**          | **`ColumnVisibilityState`** |

### Changes that typecheck SILENTLY — read these twice

Nothing below is a compile error. Each changes runtime behaviour on code that
still builds:

- **Shift-click range selection is ON by default.** `row.getToggleSelectedHandler()`
  now selects a _span_ of rows on a shift-click. Every grid Sovrium had shipped
  selected exactly one, so the grid passes `enableRowRangeSelection: false`
  explicitly. Wiring a new selection checkbox means deciding this deliberately.
- **`getIsSomeRowsSelected()` semantics moved.** Re-check indeterminate-checkbox
  logic against the real instance rather than assuming the v8 meaning.
- **`useTable` returns a fresh object every render** — see the pitfall below.

## The house pattern — `table-features.ts`

Every v9 table in this repo declares its capabilities in one module beside the hook
that uses them. The reference implementation is
`src/presentation/islands/data-table/island/table-features.ts`. Copy its shape
rather than inlining a registry at the call site.

```ts
import {
  columnFilteringFeature,
  columnOrderingFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  globalFilteringFeature,
  metaHelper,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  type Cell,
  type CellContext,
  type Column,
  type ColumnDef,
  type Header,
  type HeaderGroup,
  type ReactTable,
  type Row,
} from '@tanstack/react-table'

export interface DataTableColumnMeta {
  readonly frozen?: boolean
  readonly cellStyle?: readonly CellStyleCondition[]
  readonly field?: string
  readonly editable?: boolean
}

export const dataTableFeatures = tableFeatures({
  columnFilteringFeature,
  columnOrderingFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  columnMeta: metaHelper<DataTableColumnMeta>(),
})

export type DataTableFeatures = typeof dataTableFeatures
export type DataTableInstance = ReactTable<DataTableFeatures, TableRecord>
export type DataTableColumnDef = ColumnDef<DataTableFeatures, TableRecord>
export type DataTableRow = Row<DataTableFeatures, TableRecord>
export type DataTableCell = Cell<DataTableFeatures, TableRecord>
export type DataTableGridColumn = Column<DataTableFeatures, TableRecord>
export type DataTableHeader = Header<DataTableFeatures, TableRecord>
export type DataTableHeaderGroup = HeaderGroup<DataTableFeatures, TableRecord>
export type DataTableCellContext = CellContext<DataTableFeatures, TableRecord>
```

Six rules this module encodes, each of which cost something to learn:

1. **`ReactTable`, not `Table`.** Only the React wrapper carries `.state`. The core
   `Table` — which is what `HeaderContext.table` hands you — does not; it carries
   `.atoms` instead.
2. **Alias every container type once.** Repeating `ColumnDef<DataTableFeatures, TableRecord>`
   across 22 sites is how a generic drifts. Note the grid's column alias is
   **`DataTableGridColumn`**, not `DataTableColumn`: the domain schema already
   exports `DataTableColumn` for the _authored_ column config, and several files
   import both.
3. **Type `columnMeta` through `metaHelper<T>()`**, never `{} as T`. The assertion
   form trips `@typescript-eslint/no-unnecessary-type-assertion`, whose autofix
   quietly degrades the meta type to `{}`. Typing meta once also deletes the
   per-read-site `as { frozen?: … }` casts, where a renamed key used to typecheck
   at every reader and fail only at runtime.
4. **Register only what can run.** `sortedRowModel` and `paginatedRowModel` are
   absent because `manualSorting`/`manualPagination` are hardcoded `true` and the
   corresponding getters short-circuit to the previous stage under those flags —
   they could never execute. `filteredRowModel` _is_ required: `manualFiltering` is
   a runtime flag that is false for most data sources, and the model also backs
   `getFilteredSelectedRowModel()`.
5. **Some features are prerequisites of others.** `columnResizingFeature` requires
   `columnSizingFeature`; `columnFilteringFeature` is a type-level slot prerequisite
   for `filteredRowModel`. The compiler reports these as a _string-literal type_ —
   read the literal, it names what is missing.
6. **Never `stockFeatures`.** It ships faceting, grouping, pinning, aggregation and
   cell-selection to the browser whether or not the grid uses them.

> **Import only from `@tanstack/react-table`.** Reaching into `@tanstack/table-core`
> directly fails `bun run clean` with `Unlisted dependencies` — it is a transitive
> package, not a declared one.

## Reading state

`table.getState()` is gone. Which replacement applies depends on which object you hold:

| You hold                                        | Read state with             | Example                                              |
| ----------------------------------------------- | --------------------------- | ---------------------------------------------------- |
| `ReactTable` (from `useTable`)                  | `table.state.<slice>`       | `table.state.pagination`, `table.state.columnOrder`  |
| Core `Table` (e.g. `header.getContext().table`) | `table.atoms.<slice>.get()` | `header.getContext().table.atoms.columnSizing.get()` |

The `atoms` form is not a fallback — it is the correct API inside a header or cell
context, which hands you the core instance. With the relevant feature registered,
the atom is non-optional.

## Pitfall — `useTable` returns a fresh object every render

This is the one behaviour change with no compile-time signal at all, and it is a
real regression risk in any code that memoizes on the table.

Verified in `node_modules/@tanstack/react-table/dist/useTable.js`:

```js
return useMemo(() => ({ ...table, options: tableOptions, state }), [table, tableOptions, state])
```

The **core** instance (`table`, held in `useState`) is identity-stable across
renders — that part is fine. What is _returned_ is a spread wrapper whose memo
depends on `tableOptions`, and `tableOptions` is a fresh object literal on every
render. So the returned value is a new object every render, where v8's
`useReactTable` was identity-stable.

**Consequence**: any `useCallback` / `useMemo` / `useEffect` keyed on `[table]`
re-allocates on every render. Four such `useCallback` sites exist in the data-table
island today; each allocates a closure and nothing more, so they were deliberately
left as-is.

**Remedies, should a site become hot** — both are a _performance change, not part of
the migration_, and belong in their own commit with a measurement attached:

- memoize the options object so the memo dependency stabilises, or
- pass a **selector** as `useTable`'s second argument and subscribe to the narrow
  slice through `table.Subscribe`.

Also: **do not use `table.store`.** It is deprecated on `ReactTable`.

## Other v9 rules worth knowing

- **Do not destructure `Row`, `Cell` or `Column` instances** — their methods depend on
  instance identity. Destructuring `CellContext` (`({ getValue, row })`) is fine:
  `cell_getContext` wraps `getValue` in an arrow, and the codebase relies on this.
- **`data` and `columns` accept `ReadonlyArray`.** The v8-era `records as TableRecord[]`
  and `[...allColumns]` copies existed only to satisfy v8's mutable signatures —
  delete them rather than porting them.
- **No sort/filter function registries are needed here.** Nothing in `src/` names a
  custom sort or filter function (the defaults are `'auto'`), so the
  `sortingFn → sortFn` rename is a no-op in this codebase.

## Rendering

`flexRender` is unchanged; the instance also exposes `table.FlexRender`. Header and
body rendering read the same as v8:

```tsx
{
  table.getHeaderGroups().map((headerGroup) => (
    <tr key={headerGroup.id}>
      {headerGroup.headers.map((header) => (
        <th
          key={header.id}
          style={{ width: header.getSize() }}
        >
          {header.isPlaceholder
            ? null
            : flexRender(header.column.columnDef.header, header.getContext())}
        </th>
      ))}
    </tr>
  ))
}
```

`header.getSize()` comes from `columnSizingFeature`, `row.getVisibleCells()` from
`columnVisibilityFeature`, `getCanResize()` / `getResizeHandler()` from
`columnResizingFeature`. A method that is unexpectedly missing almost always means
its feature is not registered.

## Sovrium-specific patterns

### Presentation layer only

TanStack Table is confined to `src/presentation/islands/data-table/`:

- **Table state and logic**: React components inside the island
- **Data fetching**: TanStack Query against the records API
- **Aggregation and business rules**: Effect.ts in the application layer
- **Grouping**: **not** TanStack's grouping feature — the grid partitions its own rows
  in `group-order.ts`, which is what lets a level group by a field the grid does not
  render as a column

### Server-driven by default

`manualSorting`, `manualPagination` and `pageCount` come from the server response;
`manualFiltering` follows a per-response `serverFiltered` flag. Client-side row
models are the exception here, not the default — which is why only one is registered.

### Payload

The data grid is lazy (`island-registry.ts`). `scripts/drift/check-performance-budget.ts`
guards it against cross-chunk duplication using the marker `rowSortingFeature`. If
you change how the library is bundled, **re-measure** that marker against a real
build rather than adjusting it from documentation; that script's docstring gives the
procedure and records the current readings.

## Best practices

1. Declare features in a `table-features.ts` beside the hook; never inline `tableFeatures({...})` at a call site
2. Alias every container type once, from that module
3. Memoize `columns` with `useMemo` and keep `data` referentially stable
4. Type `columnMeta` via `metaHelper<T>()` and delete per-site meta casts
5. Register only the row models that can actually run under your `manual*` flags
6. Use stable row IDs (`getRowId`) — array indices break selection when data changes
7. Prefer server-side sorting, filtering and pagination for large datasets
8. Keep semantic table markup (`table` / `thead` / `tbody` / `tr` / `th` / `td`) for accessibility

## Common pitfalls

- Unstable `data` reference — infinite re-renders
- Forgetting a feature and reading the missing-method error as a library bug
- Memoizing on `[table]` and assuming it is stable (see the pitfall section)
- Destructuring `Row` / `Cell` / `Column` instances
- Importing from `@tanstack/table-core` (fails knip)
- Using `stockFeatures` and shipping unused features to the browser
- Leaving shift-click range selection on by accident
- Assuming a CJS build exists — v9 is ESM only

## References

- Documentation: https://tanstack.com/table/latest
- v8 → v9 migration guide: https://tanstack.com/table/latest/docs/guide/migrating-to-v9
- API reference: https://tanstack.com/table/latest/docs/api/core/table
- GitHub: https://github.com/TanStack/table
- House pattern: `src/presentation/islands/data-table/island/table-features.ts`
- Bump procedure: `@docs/infrastructure/dependency-bump-checklist.md`
