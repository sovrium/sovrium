# Data Table Component

> **Feature Area**: Pages - Interactive Data Table
> **E2E Specs**: `specs/pages/data-components/data-table/`

---

## Overview

Sovrium pages can include interactive data table components that bind to table data (optionally via a saved view) and provide a rich grid experience: column configuration, row selection, inline editing, toolbar controls, grouping, summary rows, bulk actions, and conditional cell styling. The data table is a page section component (`type: 'table'`) that composes existing schemas (DataSource, Action, View) with presentation-specific configuration.

### Schema Conventions (apply across all examples below)

- **Field names**: snake_case only — `order_number`, `created_at`, `due_date` (not `orderNumber`/`createdAt`/`dueDate`). Enforced by `FieldNameSchema` (PostgreSQL identifier rules: lowercase letters, digits, underscores).
- **Numeric field types**: use `integer` (or `decimal`/`currency`/`percentage`/`autonumber`/`count`/`rating`/`progress`) — there is **no `number` type**.
- **Component type literal**: `table` (kebab-case). The on-DOM attribute is `data-component-type="data-table"` (set by `component-renderer.tsx`).
- **Page IDs**: must be **strings** (`id: '1'`, `id: 'home'`), not numeric literals.
- **Action columns**: discriminated by **`type: 'actions'`**, not `field: 'actions'`.
- **Toast shape**: `{ message, variant?, duration? }` with `variant ∈ success | error | warning | info` (no `title/description/destructive`).
- **Action types**: `auth | crud | automation | filter` (a row click also takes `navigate`).
- **dataSource.filter / dataSource.sort**: arrays of conditions — `filter: [{ field, operator, value }]`, `sort: [{ field, direction }]`. Single-object form is invalid.
- **dataSource.pagination**: `{ pageSize, style? }`. Component-level `pagination` (sibling of `dataSource`) supports `pageSize / position / serverSide`; the sizes a reader may pick are the engine's. There is no `cursor` field.
- **Visibility condition**: `condition.operator ∈ eq | neq` only; `condition.value` must be a string. For role-based visibility use `visibility.roles`.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-001: Display and Layout

**As a** developer,
**I want to** add a data table to a page and control how rows, columns, groups, toolbar controls, and conditional cell styles are presented,
**so that** I can display tabular data in a rich, well-formatted interactive grid.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: orders
    path: /orders
    components:
      - type: table
        dataSource:
          table: orders
        emptyMessage: No orders found
        rowHeight: medium
        striped: true
        columns:
          - field: name
            label: Customer Name
            width: 200
            minWidth: 100
            frozen: true
          - field: amount
            align: right
            format: currency
          - field: status
            cellStyle:
              - when: { eq: shipped }
                className: bg-green-50 text-green-700
              - when: { eq: cancelled }
                className: bg-red-50 text-red-400 line-through
        summary:
          - field: total
            function: count
            label: Total Orders
          - field: amount
            function: sum
            label: Revenue
        pagination:
          pageSize: 25
          position: bottom
```

The grid draws no controls of its own: a search box, a filter bar or an Export button is a page component beside it, publishing on a channel the grid subscribes to (see the composed toolbar story below).

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                 | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-001                  | `type: 'table'` is a valid component type in page components                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-002                  | `dataSource.table` binds the grid to a table                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-003                  | Columns are auto-generated from table fields when omitted                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-004                  | `emptyMessage` is displayed when no records match                                                                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-005                  | `rowHeight`, `striped`, `bordered` control visual appearance                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-006                  | `columns[].field` references a table field for display                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-007                  | `label` overrides the column header text                                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-008                  | `width`, `minWidth`, `align`, `frozen` control column layout                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-009                  | `format` applies display formatting (currency, relative-date, etc.)                                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-010                  | A text column sorts by its field type with no flag, and a `visible: false` column is left out                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-020                  | `groupBy.field` groups rows by the specified field                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-021                  | `collapsed: true` starts groups in collapsed state                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-022                  | `summary` renders aggregate row with count/sum/avg/min/max                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-024                  | A grid draws no toolbar of its own, and an Export button composed beside it is offered                                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-025                  | Search config provides global search with debounce                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-026                  | `pagination` provides page navigation with size options on a grid of several pages                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-027                  | The row height is the one the grid declares, and readers are offered no density control                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-028                  | `cellStyle[].when` matches cell value against operator condition                                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-029                  | `cellStyle[].className` applies Tailwind classes when condition met                                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-030                  | Multiple conditions are evaluated in order (first match wins)                                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-062                  | `frozen: true` keeps a column's HEADER anchored while the grid scrolls horizontally (a non-frozen header moves, the control)                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-063                  | `frozen: true` keeps a column's BODY CELLS anchored under their header while the grid scrolls horizontally                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-064                  | `groupBy.direction: desc` orders the group HEADERS from last to first                                                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-065                  | A group header counts every matching record in the VIEW, not only those on the loaded page                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-066                  | Grouping by a select/status field orders headers by the DECLARED option order, not alphabetically                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-070                  | `pagination.position: both` renders a pager above AND below the grid                                                                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-071                  | `pagination.position: top` renders the single pager above the grid                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-072                  | A row fills from its value's declared option colour, and a value declaring none is left unfilled                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-073                  | `layout: fill` sizes the grid to the height its bounded parent leaves it and gives the grid the scroll                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-074                  | Under `layout: fill` the header row stays in place while the rows scroll beneath it                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-075                  | Under `layout: fill` the pager stays on screen at the grid's bottom edge, without scrolling past the rows                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-076                  | Omitting `layout` draws the default: the grid takes its natural height and the page scrolls (the control)                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-DISPLAY-REGRESSION   | User can complete full data table display & layout workflow                                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-PAGER-REGRESSION     | A grid places its pagers where `pagination.position` asks                                                                                                                                                                                 | [ ]    |
| APP-PAGES-DATATABLE-LAYOUT-REGRESSION    | A grid asked to fill its container owns the scroll and keeps its header and pager on screen                                                                                                                                               | [ ]    |
| APP-PAGES-DATATABLE-080                  | A column the grid announces as sortable can be sorted from the keyboard, and sorting it leaves the column named after its field                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-SORT-REGRESSION      | A reader who never touches a pointer sorts a grid and finds the columns still named after their fields                                                                                                                                    | [ ]    |
| APP-PAGES-DATATABLE-081                  | Fixed siblings that over-subscribe a `layout: fill` column leave the grid its header plus three rows, and the column scrolls                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-082                  | An authored `columns[].width` is the width that column is DRAWN at, and a column declaring none is unaffected                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-084                  | An authored column align is the alignment of that column header and cells                                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-085                  | The pager page readout stays on one line on a phone-width screen, and still says Page 1 of 3 to assistive technology: the phone readout is the compact `1/3`, with the whole sentence in visually hidden text beside it                   | ✅     |
| APP-PAGES-DATATABLE-ALIGN-REGRESSION     | A grid aligns the columns it is told to align                                                                                                                                                                                             | [ ]    |
| APP-PAGES-DATATABLE-086                  | A whole-number currency column (`precision: 0`) groups thousands in the page language (`€48,500` on an English page, the browser's own French currency convention on a `fr-FR` page) unless its field declares `thousandsSeparator: none` | ✅     |
| APP-PAGES-DATATABLE-CURRENCY-REGRESSION  | A whole-number currency column is grouped in the page language                                                                                                                                                                            | [ ]    |
| APP-PAGES-DATATABLE-094                  | A grid's header row, and the grid around it, are drawn on a whole number of pixels                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-METRICS-REGRESSION   | A grid is drawn on whole pixels                                                                                                                                                                                                           | [ ]    |
| APP-PAGES-DATATABLE-096                  | A table written row by row (`tableHeaders` and `tableRows`) draws every row, and the table, on a whole number of pixels                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-METRICS-REGRESSION-2 | A table the server writes row by row is drawn on whole pixels                                                                                                                                                                             | [ ]    |
| APP-PAGES-DATATABLE-097                  | The sort glyph of a sortable header reaches 4.5:1 on the header, in the light and the dark scheme                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-CONTRAST-REGRESSION  | A ward manager reads which columns sort, in either scheme                                                                                                                                                                                 | [ ]    |

#### Whole-number currency amounts are grouped (APP-PAGES-DATATABLE-086)

A `format: currency` column over a field declaring `currency: EUR` and `precision: 0` draws
`€48,500` on an English page and `48 500 €` on a French one. The grid cell, the summary row beneath
it and a kanban card footer all call one formatter.

The rule `-086` pins: when a field declares no `thousandsSeparator`, the amount is grouped, in the
page's language. An English page reads `€48,500` or `€48,500.00` — the same string
`APP-PAGES-KANBAN-020` pins for the footer. A `fr-FR` page reads whatever
`Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })` prints at the field's
precision; the spec takes the expected string from the browser's own `Intl`, so the narrow no-break
space cannot fail the comparison on a technicality.

> A declared `thousandsSeparator` — `none` included — wins for the grouping only. On a non-English
> page the language places the symbol unless the field also declares `symbolPosition` — `48500 €` on
> a French page for the `none` column. Pinned by `APP-PAGES-DATATABLE-DISPLAYCFG-005`.

The records API is the other consumer and is locale-neutral (`API-TABLES-RECORDS-FORMAT-025` /
`-026`): it has no page to read a language from.

#### `columns[].width` (APP-PAGES-DATATABLE-082)

An authored `width` is the width its header and cells are drawn at, before and after the reader
drags a resize handle. `-082` measures the header box and pairs it with an unauthored column as the
control: without it, "the header is 300px wide" would also pass on a grid that sized every column
alike.

`-008` asserts the `frozen` attribute only; `-082` carries the width's contract.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` → `DataTableSchema`, `FieldColumnSchema`, `DataTableGroupBySchema`, `DataTableSummaryItemSchema`, `DataTableToolbarSchema`, `DataTableSearchSchema`, `DataTablePaginationSchema`, `CellStyleConditionSchema`

#### `layout: fill` (APP-PAGES-DATATABLE-073 … -076)

`layout` accepts `flow | fill`
(`src/domain/models/app/pages/components/component-types/data/table/layout.ts`). In flow, the grid
takes its natural height and the page scrolls. With `fill`, the grid takes the height its bounded
parent leaves it, scrolls its own rows, and keeps its header and pager on screen.

The specs carry three pages of rows, so that the rows past the fold of a bounded column are really
past it.

What each of the four specs holds:

- **-073** is the sizing claim, and its control is the clipped page: the grid's
  content overflows the box it was given while NOTHING scrolls. That control is
  what proves the seed is genuinely taller than the viewport, without which
  "the column does not scroll" would be satisfied by an empty table.
- **-074** and **-075** are the two consequences a reader notices, and they fail independently: an
  implementation can give the grid its own scroll box and still let the header scroll inside it, or
  pin the header and leave the pager below the fold.
- **-076** is the CONTROL for the whole feature: a grid with no `layout` key on an ordinary page
  takes its natural height, the page scrolls, and nothing is pinned.

`fill` needs a bounded ancestor and does not create one, so the specs build that ancestor out of
ordinary `container` components: a viewport-tall frame that hides its overflow, and one scrolling
column inside it. The platform contract is about how the table behaves inside such a parent, and it
is testable without the operator console.

It spans four places: the SSR host's classes (`island-data-components.tsx`), the prop builder and
the island's prop allowlist, the island's own wrapper (`view/data-table-view.tsx`), and the scroll
box plus `<thead>` (`island/table-content.tsx`, `body-header.tsx`).

**`fill` cannot reach through a `tabs` panel on its own.** The chain of bounded
parents has one link a page author cannot dress: the tabs island's mount host
carries no class, deliberately, so that the tab layout lives on exactly one
element in each state (`APP-PAGES-TABS-017` / `-018`). A tab set therefore
declares `layout: fill` of its own to pass the bound through — see
`APP-PAGES-TABS-021` in
[`../layout/tabs-container.md`](../layout/tabs-container.md). A grid inside a
panel needs BOTH keys; either one alone leaves it at its natural height.

**`fill` has a FLOOR (APP-PAGES-DATATABLE-081).** `fill` hands the grid its parent's LEFTOVER height
(`TABLE_FILL_SHELL` and `TABLE_FILL_SCROLL`,
`src/presentation/design/table-shell-default-classes.ts`). When the grid's fixed siblings sum past
the column, the grid keeps the floor and the column scrolls, so a grid never resolves to a scroll
box of no height.

The floor is stated in the grid's own rhythm — **the header row plus three data rows** — rather than
in pixels, because `rowHeight` resolves to `h-9` / `h-11` / `h-14` (36 / 44 / 56px) and
`design.density` moves the header's padding through `--sv-density-row-y`, so a constant would be
three rows at one density and one and a half at another. Three rather than one because the header is
drawn INSIDE this scroll box and pinned to it, permanently spending part of it: a one-row floor buys
the reader chrome and a sliver.

The page itself never scrolls for it: the excess belongs to the COLUMN, the one box in the chain
that was given an overflow to spend it on, and the grid's own scroller is still the box the rows
move inside. Nor is the floor bought by shrinking the SIBLINGS, which moves the clipping rather than
ending it.

#### `pagination.position` places the pager (APP-PAGES-DATATABLE-070 / -071)

`DataTablePaginationSchema.position` accepts `top | bottom | both`
(`src/domain/models/app/pages/components/pagination.ts`).

`GridBody` places the pager from `paginationConfig.position`, defaulting to `bottom`, and emits it
before `TableContent`, after it, or both. `-070` / `-071` assert that, and `-PAGER-REGRESSION` walks
all three values.

Placement is observable only as document order, which is why `-070` / `-071` read the ordered
sequence of pagers and grid inside the host rather than counting a locator.

#### Page sizes above 100 are refused at validation

A grid page size above the 100 rows the records API serves in one request is
refused at validation — see `US-PAGES-DATA-COMPONENTS-DATA-TABLE-PAGE-SIZE`.
Reading every row on one screen is `US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOAD-MORE`.

#### `frozen` pins the column (APP-PAGES-DATATABLE-062 / -063)

Header and body cells of a `frozen: true` column both stay anchored across a horizontal scroll.
`-062` / `-063` assert that by measuring position, each paired with a non-frozen control column that
must move; `-008` asserts only the `data-frozen` attribute.

#### One-level grouping (APP-PAGES-DATATABLE-064 / -065 / -066)

`groupBy.field` names a single field here; nested levels are specified in
`US-PAGES-DATA-COMPONENTS-DATA-TABLE-NESTED-GROUP` below, and a `groupBy` naming one field keeps
every behaviour this section describes.

**`direction` orders the group headers.** The order is resolved in `…/data-table/group-order.ts` and
applied where the group buckets are built. Note the **homograph**: `ViewGroupBySchema.direction`
(`…/tables/views/group-by.ts`) shares the name but is a different option with a different mechanism
— it compiles into the generated view's SQL `ORDER BY` (`view-generators.ts` →
`generateOrderByClause`).

**Group counts describe the view, not the page.** `use-data-table-query.ts` sends `?groupBy=` on the
same request that carries the summary footer's `?aggregate=`, and the records API answers `groups:
[{ name, count }]` over the full filtered set (`createListRecordsProgram`, `computeSimpleGroups`;
the field is permission-checked by `validateGroupByParam`). Each header reads its whole-view count;
the loaded-row count is the fallback for a system source, which has no records API to ask.

Grouping and aggregating are two questions about the same view, not two modes, so the response
carries `groups` and `aggregations` together.

**A select field orders its groups by its declared options.** A field that declares options is
ordered BY those options (a pipeline reads `Prospect→Lost`, an order board `Draft→…→Cancelled`;
undeclared values trail, alphabetically), and `desc` reverses that; a field without options falls
back to a numeric-aware value sort, and with no declaration and no stated `direction` the encounter
order is left untouched. Kanban reads a declaration the same way (`resolveKanbanGroupByOptions`): a
grid and a board grouped on the same field agree about that field's order.

-064 / -065 / -066 assert the rendered header TEXT: the full ordered sequence, and a count taken
across a real page boundary with a single-page group beside it as the control.

Note: `frozen` (the author's per-column config) is unrelated to `frozenColumns` (a per-user
saved-view preference, an integer count, in `user-table-preferences-repository`). Neither is wired
to the other.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-SORT-CONTROL: Sort control

**As a** developer,
**I want to** have every sortable column of a grid offer its sort as a named button, with its glyph drawn where it means something,
**so that** a keyboard or screen-reader user can find and press the sort, and a reader of an empty or unsorted grid is not shown a row of arrows that do nothing.

### Overview

Reference: shadcn/ui Data Table

shadcn/ui's sortable header is a ghost `Button` wrapping the column's title and its arrow.

- `-001` puts one focusable button in each sortable header, named **exactly** the column label. The name is the label and not "Sort by Nurse" on purpose: a column header takes its name from its contents, so an action-named button would rename every column (`APP-PAGES-DATATABLE-080`). The state is announced in `aria-sort` on the `<th>`, and the header is one tab stop.
- `-002` draws the glyph on the sorted column, and on another sortable column only while its header is pointed at or its button has focus.
- `-003`: a grid with no rows offers no sort control and draws no glyph, then offers it once a row arrives.

`APP-PAGES-DATATABLE-097`'s contrast reading measures every glyph in the DOM, painted or not; it holds as long as a glyph's colour reaches 4.5:1 when it is drawn.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                            | Status |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-SORT-CONTROL-001        | Each sortable header holds one focusable button named exactly the column label, which sorts on Enter; the header keeps its name and `aria-sort`, and is one tab stop | ✅     |
| APP-PAGES-DATATABLE-SORT-CONTROL-002        | The sort glyph is drawn on the sorted column, and on another sortable column only while its header is pointed at or its button has focus                             | ✅     |
| APP-PAGES-DATATABLE-SORT-CONTROL-003        | A sortable grid with no rows offers no sort control and draws no sort glyph                                                                                          | ✅     |
| APP-PAGES-DATATABLE-SORT-CONTROL-004        | A column offers a sort by its field type, and a rich-text or JSON column offers none                                                                                 | ✅     |
| APP-PAGES-DATATABLE-SORT-CONTROL-005        | A column whose header has no text offers no sort                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-SORT-CONTROL-006        | A grid paging through a system endpoint offers a sort on the keys the endpoint names, and none on a label it computes                                                | ✅     |
| APP-PAGES-DATATABLE-SORT-CONTROL-REGRESSION | A ward manager finds and presses a named sort on every column, the glyph showing where it means something, and an empty rota offers none                             | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------- |
| APP-PAGES-DATATABLE-SORT-CONTROL-001 .. -006 + -REGRESSION | `specs/pages/data-components/data-table/sort-control.spec.ts` |

### Implementation References

- **Header**: `src/presentation/islands/data-table/column-header/header-label.tsx`, `header-cell.tsx`, `sort-glyph.tsx`, `sort-state.ts`
- **Related**: `APP-PAGES-DATATABLE-080` (keyboard sort, the header keeps its name), `APP-PAGES-DATATABLE-097` (glyph contrast)

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-003: Interactions and Configuration

**As a** developer,
**I want to** enable inline editing, row selection with bulk actions, full server-side configuration, and nested data tables,
**so that** users can interact with grid data directly and I can deliver production-ready interactive grids in any layout context.

### Configuration

```yaml
pages:
  - id: '10' # Page IDs are STRINGS, not numeric literals
    name: order-management
    path: /orders
    components:
      - type: table
        dataSource:
          table: orders
          filter:
            - field: status
              operator: neq
              value: archived
          sort:
            - field: created_at
              direction: desc
          pagination:
            pageSize: 25
        pagination:
          pageSize: 25
          position: bottom
        columns:
          - field: customer
            label: Customer Name
            editable: true
          - field: amount
            label: Amount
            align: right
            format: currency
          - field: status
            label: Status
          - type: actions
            label: Actions
            actions:
              - label: Mark Shipped
                icon: truck
                action:
                  type: crud
                  operation: update
                  table: orders
                  data: { status: shipped }
                  onSuccess:
                    toast:
                      message: Order Shipped
                      variant: success
                  onError:
                    toast:
                      message: Update Failed
                      variant: error
        selection:
          mode: multiple
          showCheckboxes: true
        bulkActions:
          - label: Mark Shipped
            icon: truck
            confirm: Mark {count} orders as shipped?
            action:
              type: crud
              operation: update
              table: orders
              data: { status: shipped }
              onSuccess:
                toast:
                  message: '{count} orders marked as shipped'
                  variant: success
              onError:
                toast:
                  message: Some orders could not be updated
                  variant: error
        emptyMessage: No orders found
        striped: true
        # `onRowClick` accepts an Action (auth | crud | automation | filter).
        # Both `onSuccess` and `onError` follow the ActionResponse shape:
        #   { navigate?: string, toast?: { message, variant?, duration? } }
        onRowClick:
          type: navigate
          path: /orders/$record.id
          onSuccess:
            toast:
              message: Opening order
              variant: info
              duration: 2000
          onError:
            toast:
              message: Could not open order
              variant: error
              duration: 5000
```

A data table can also be embedded as a nested child component (inside a `container` section), where all of the above features continue to work.

### Acceptance Criteria

| Spec ID                                                                                                                                                                                                                                                                     | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Status |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-011                                                                                                                                                                                                                                                     | `editable: true` enables inline editing for a column                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-012                                                                                                                                                                                                                                                     | `editable: false` overrides table-level edit permission                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-013                                                                                                                                                                                                                                                     | Editable defaults follow table-level field permissions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-014                                                                                                                                                                                                                                                     | Editing respects field type (text input, dropdown, date picker)                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-031                                                                                                                                                                                                                                                     | Inline edit change persisted to database after confirmation (when `autoSave` is not configured; see US-PAGES-INTERACTIVITY-AUTO-SAVE for auto-save behavior)                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-015                                                                                                                                                                                                                                                     | `selection.mode: multiple` shows checkbox column                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-016                                                                                                                                                                                                                                                     | `selection.mode: single` allows one row selection at a time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-017                                                                                                                                                                                                                                                     | `bulkActions` appear when rows are selected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-018                                                                                                                                                                                                                                                     | `confirm` shows confirmation dialog with {count} substituted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-019                                                                                                                                                                                                                                                     | Bulk actions reuse ActionSchema (crud, auth, filter)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-032                                                                                                                                                                                                                                                     | Executing bulk delete soft-deletes selected records in database                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-033                                                                                                                                                                                                                                                     | Executing bulk update persists changes to database                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-034                                                                                                                                                                                                                                                     | Full data table renders with all configured features                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-035                                                                                                                                                                                                                                                     | `dataSource.filter[]` pre-filters rows server-side                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-036                                                                                                                                                                                                                                                     | `dataSource.sort[]` applies default sort order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-037                                                                                                                                                                                                                                                     | Component-level `pagination` controls initial page size                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-038                                                                                                                                                                                                                                                     | Action columns (`type: actions`) render action buttons per row                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-039                                                                                                                                                                                                                                                     | `action.onSuccess.toast.message` displays success notification                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-047                                                                                                                                                                                                                                                     | `bulkActions` with confirmation and toasts work: the dialog names the selection count, confirming renders the `onSuccess` toast and refreshes the table in place without a page navigation, and an action the records API refuses renders the `onError` toast instead                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-048                                                                                                                                                                                                                                                     | Data table renders correctly as a child of a container `section`                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-049                                                                                                                                                                                                                                                     | All data table features work inside nested `children` context                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-050                                                                                                                                                                                                                                                     | Nested `dataSource.filter[]/sort[]/pagination` control server queries                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-051                                                                                                                                                                                                                                                     | Nested action columns (`type: actions`) with toast feedback                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-052                                                                                                                                                                                                                                                     | Nested `bulkActions` with confirmation and toasts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-053                                                                                                                                                                                                                                                     | `onRowClick.path` substitutes `$record.X` tokens against the clicked row's data before navigation                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-054                                                                                                                                                                                                                                                     | `onRowClick.path` without `$record` tokens navigates verbatim                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION                                                                                                                                                                                                                                 | User can complete full data table interactions & configuration workflow                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-078                                                                                                                                                                                                                                                     | `columns[].actions[].variant: destructive` paints the row action in the solid error fill AND its paired foreground, while a sibling action naming no variant keeps the raised secondary surface                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-079                                                                                                                                                                                                                                                     | An omitted `variant` is BYTE-IDENTICAL to an explicit `variant: secondary` (same class string, not merely the same colour), and `variant: ghost` is quiet: transparent fill, muted ink                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-2                                                                                                                                                                                                                               | An author gives one row action the danger weight and leaves the rest alone (split regression; `test.fixme()` until a renderer reads the key)                                                                                                                                                                                                                                                                                                                                                                                                | [ ]    |
| APP-PAGES-DATATABLE-083                                                                                                                                                                                                                                                     | A `confirm` gate the operator has OPEN survives the grid re-reading itself: a refresh landing underneath an unanswered destructive question leaves the question on screen, and answering it still commits against the row it was armed for. Holds for the row-action gate (`ActionButton`'s `confirming` state) AND the standalone-button twin (`openFetchConfirmObjectGate`), which parents the dialog into a React subtree with `insertAdjacentElement`. No remedy is named: an overlay root and a record-keyed re-attach both satisfy it | ✅     |
| APP-PAGES-DATATABLE-092                                                                                                                                                                                                                                                     | A bulk update is checked against the rows it will write, as a PATCH of each row is, so it cannot hand the selected records to someone else                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-093                                                                                                                                                                                                                                                     | A bulk update carrying a key that names no field is refused with the records API's 400 and writes nothing; a bulk update clears a field with JSON `null`                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-101                                                                                                                                                                                                                                                     | A row action's object `confirm` fills `$record.*` in its title and message from the row it was armed for                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-102                                                                                                                                                                                                                                                     | A row action's string `confirm` fills `$record.*` in its prompt from the row it was armed for                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-103                                                                                                                                                                                                                                                     | A record value holding markup is printed in the confirm as text, never drawn                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-3                                                                                                                                                                                                                               | An operator answers a destructive question the grid refreshed underneath                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-4                                                                                                                                                                                                                               | A bulk update writes what the records API would write, or nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | [ ]    |
| APP-PAGES-DATATABLE-095                                                                                                                                                                                                                                                     | A row action's `fetch` body sends an escaped record token (`\$record.name`) as the token itself, without the backslash, while an unescaped token beside it is filled from the clicked row                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-5                                                                                                                                                                                                                               | An editor makes a variant of a snippet whose usage advice quotes a record token as written                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-099                                                                                                                                                                                                                                                     | A configured column on a field its reader may not read is neither drawn nor named in the page                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-6                                                                                                                                                                                                                               | A grid draws no configured column its reader may not read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-104                                                                                                                                                                                                                                                     | A row action of `type: automation` starts a run of that automation, its `inputData` filled from the row that was clicked, exactly as a page button with the same action does                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-105                                                                                                                                                                                                                                                     | A bulk action whose `confirm` is an object `{ message, confirmLabel, cancelLabel }` is answered by the buttons it names, while a string `confirm` keeps the default Confirm and Cancel                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION-9                                                                                                                                                                                                                               | An operator deletes the checks she selected by answering the button that says Delete (regression, folded into `APP-PAGES-DATATABLE-INTERACTIONS-REGRESSION`)                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-106                                                                                                                                                                                                                                                     | A row action's button is disabled, marked busy, draws a spinner and reads "Saving…" until its request is answered; the same action on another row stays enabled and sends its own request meanwhile, and a second press of the busy one sends nothing                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-PENDING-REGRESSION                                                                                                                                                                                                                                      | An operator ships two orders from their rows on a slow connection, one press each                                                                                                                                                                                                                                                                                                                                                                                                                                                           | [ ]    |
| APP-PAGES-DATATABLE-107                                                                                                                                                                                                                                                     | When a row action is refused, its button is given back with the focus on it, and its `onError` toast shows                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-108                                                                                                                                                                                                                                                     | An automation row action whose `onSuccess.navigate` names `$record.id` takes the reader to the address of the row that was pressed, never another row's, once its start is accepted                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-OUTCOME-REGRESSION                                                                                                                                                                                                                                      | A reader starts an automation from one row and lands on that row's page                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | [ ]    |
| APP-PAGES-DATATABLE-109                                                                                                                                                                                                                                                     | An automation row action whose `onSuccess` sets `close: true`, in a table shown in a dialog, closes that dialog once its start is accepted, after its toast, without reloading the page                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-110                                                                                                                                                                                                                                                     | When the start of a row action that would close is refused, the dialog holding the table stays open and the `onError` toast shows                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-111                                                                                                                                                                                                                                                     | A row action gated by a confirm dialog with its own title and buttons, whose `onSuccess` sets `close: true`, closes the dialog holding the table once the reader confirms and the action is accepted, as a row action gated by a one-line prompt does                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-112                                                                                                                                                                                                                                                     | A row action that writes the pressed row (`crud`) follows its `onSuccess.navigate` once the write is accepted, with `$record.*` filled from that row, as an automation or `fetch` row action does                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-113                                                                                                                                                                                                                                                     | A row action whose `onSuccess` shows a toast and moves to another page shows that toast on the page it lands on                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-CLOSE-REGRESSION                                                                                                                                                                                                                                        | An accountant sends a reminder from the overdue list and the list closes behind her, unless the reminder is refused                                                                                                                                                                                                                                                                                                                                                                                                                         | [ ]    |
| Each criterion above pins ONE affordance at a time. What happens when an editable cell and a row action land on the SAME row — the `groupBy` x `onRowClick` shape space — is a separate contract, specified in `US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUPED-EDITING` below. |

#### Whichever confirm gates it, a row action reaches its overlay (APP-PAGES-DATATABLE-111)

The action remembers what the reader pressed, whether a one-line prompt or a dialog with its own
title, message and buttons gates it, and `close: true` closes the overlay holding the table
(DEC-534).

#### A row action that writes its row moves on too (APP-PAGES-DATATABLE-112)

A `crud` row action follows its `onSuccess.navigate`, with `$record.*` filled from the pressed row,
as an automation or `fetch` row action does (DEC-534).

#### The toast follows the reader (APP-PAGES-DATATABLE-113)

A row action whose toast sits beside a move to another page shows the toast once, on the landing
page (DEC-530).

#### A row action closes the overlay around its grid (APP-PAGES-DATATABLE-109, -110)

Once the start is accepted, `close: true` closes the innermost dialog, drawer or popover holding the
table, after the toast and before any `navigate`. A refused start closes nothing; the `onError`
toast says why. The order is the one every page action follows (DEC-508).

#### A row action's automation moves on with its row (APP-PAGES-DATATABLE-108)

A row action's automation follows the order every page action follows (DEC-508): the toast, then
`close` when the grid sits in an overlay, then `navigate`, with `$record.*` filled from the row that
was pressed, as its `inputData` is. A refused start moves nobody.

#### A bulk action's confirmation names its buttons (APP-PAGES-DATATABLE-105, DEC-466)

A bulk action's `confirm` takes a string, or an object `{ message, confirmLabel, cancelLabel }` with the field names a row action's `confirm` object uses. It carries only those three: the bar asks inline, so a title, a dialog role or a type-to-confirm input would have nothing to draw them. A label left out keeps the default, which is read from the engine's catalogue (`confirmGate.confirm`, `confirmGate.cancel`) so a French page reads Confirmer and Annuler. Pointers: `DataTableBulkActionConfirmSchema` in `src/domain/models/app/pages/components/component-types/data/table/bulk-actions.ts`; `BulkActionBar` in `src/presentation/islands/data-table/island/bulk-actions.tsx`.

#### An escaped token in a row action is sent as written (APP-PAGES-DATATABLE-095)

A backslash directly before a record token prints the token itself, without the backslash, wherever a record fills the text — the rule a page's own text follows (DEC-241). A row action fills its `url`, a download's `filename` and the string values of a `fetch` body from the clicked row, and the escape holds there as on the page: `\$record.name` is sent as `$record.name`, and an unescaped token beside it is filled. The spec reads the row the action wrote, so it pins what was sent rather than how the grid draws it.

#### A row action can start an automation (APP-PAGES-DATATABLE-104)

An action column entry `{ type: automation, name, inputData }` starts one run of the named
automation, carrying the row that was clicked. The automation's own `requiredRole` and the page's
`access` rule decide who may start it.

#### Leaving the page from a row — see `-LINKS`

`onRowClick: { type: navigate }` (`-053`, `-054`) replaces the page. Opening the
destination in a new tab instead — `openInNewTab: true` on the row click, and on
a `fetch` action in `mode: navigate` in an action column — plus a `url` cell a
reader can follow, is its own contract:
[US-PAGES-DATA-COMPONENTS-DATA-TABLE-LINKS](#us-pages-data-components-data-table-links-links-and-new-tab).

#### An open confirm gate survives a grid re-read (APP-PAGES-DATATABLE-083)

A `confirm` gate is a question the grid asked and the operator has not yet answered. It stays on
screen until she answers, whatever the grid re-reads meanwhile.

Two sites hold this, because the gate has two implementations: `ActionButton`
(`src/presentation/islands/data-table/row-actions/action-button.tsx`), and the standalone-button
twin `openFetchConfirmObjectGate` (`src/presentation/islands/runtime/confirm-gate-runtime.ts`).

The gate is a modal dialog over the page. While it is open the page behind it is inert, so the
re-read the criterion measures comes from outside: another desk changes the other row, and the
grid's own poll brings it in while the question is open.

The criterion names NO mechanism. The spec asserts only that the question is still on screen and
that answering it commits against the row it was armed for.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` → `FieldColumnSchema.editable`, `DataTableSelectionSchema`, `DataTableBulkActionSchema`, all sub-schemas (reused in children context)
- **Schema (row-action weight)**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `RowActionVariantSchema` + `ActionColumnItemSchema.variant` — four members spelled exactly as `ButtonVariantSchema` spells them (`default` / `secondary` / `ghost` / `destructive`); `outline`, `link` and `fab` are refused because none has a drawing in a 24px table row
- **Confirm gate (two implementations, one contract)**: `src/presentation/islands/data-table/row-actions/action-button.tsx` → `ActionButton`'s `confirming` state + `src/presentation/islands/runtime/inline-confirm-dialog.tsx` → `ObjectConfirmDialog` for row actions; `src/presentation/islands/runtime/confirm-gate-runtime.ts` → `openFetchConfirmObjectGate` for standalone `fetch` buttons. `APP-PAGES-DATATABLE-083` binds BOTH
- **Recipe**: `src/presentation/design/table-panel-default-classes.ts` → `computeTableActionButtonClasses` — its stated default (a trigger is NOT destructive, because it opens a question and a row of red buttons makes the question look answered) still governs an OMITTED variant. The key is the author's opt-out for the surfaces that genuinely end in a row that is gone, never an inference from `confirm`.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-TOOLBAR-CREATE: Grid record creation

**As a** developer,
**I want to** offer the create affordances of a grid only to roles allowed to create,
**so that** users can add records from the grid they are already looking at, and are never shown a control for an operation the server will refuse.

### Configuration

No AppSchema surface. Create visibility is **permission-derived** from the table's
`permissions.create` grant for the current role, surfaced to the island through the
`tablePermissions` prop. The grid's own create control is the add-row line; an Import button is a
page `button` with `{ action: openImport, table }`, drawn only for a reader the table lets create
records; a New button is a page `button` opening a form in a sheet (`openSheet`).

```yaml
tables:
  - name: contacts
    # `create` granted → the grid offers its add-row line
    permissions: { read: all, create: all, update: all, delete: all }
    fields:
      - name: email
        type: single-line-text
      - name: name
        type: single-line-text
  - name: audit_trail
    # `create` DECLARED NOWHERE → deny-by-default; no role is offered it
    permissions: { read: all }
    fields:
      - name: entry
        type: single-line-text
```

### The gate is three-state, and the middle two are distinct

| auth configured | role may create | Create controls |
| --------------- | --------------- | --------------- |
| no              | n/a             | OFFERED         |
| yes             | yes             | OFFERED         |
| yes             | no OR unknown   | ABSENT          |

`-056` covers an EXPLICIT admin-only `create` grant; `-068` covers the UNDECLARED case; `-069`
covers the no-auth row (`canCreate` is deliberately fail-open there, unlike the fail-closed
`canUpdate` — `data-source-modes.ts` states that asymmetry as intentional).

### A visitor who cannot create is shown nothing to create with (-087 .. -091)

The create button, Import and the add-row line are ONE affordance: all three create records, so all
three follow the table's create gate, wherever the grid sits in the page. The gate is written into
the grid's payload at every depth of nesting, and the island reads a missing value as permission only
in an app with no auth (`-069`).

| caller    | grid placement | `create` grant | New record | Import | add-row | API create |
| --------- | -------------- | -------------- | ---------- | ------ | ------- | ---------- |
| anonymous | any            | admin, editor  | absent     | absent | absent  | 401        |
| member    | any            | admin, editor  | absent     | absent | absent  | 404        |
| admin     | any            | admin, editor  | shown      | shown  | shown   | 201        |
| member    | any            | `all`          | shown      | shown  | shown   | 201        |

`-090` pins the open grant for a signed-in caller only.

The gate is about not promising an operation the caller does not hold, discovered otherwise only
after filling in a modal; the records API refuses an unauthorized create on its own, with a **404**.

### Acceptance Criteria

| Spec ID                                                                                | Criterion                                                                                                                                                                   | Status |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-055                                                                | A reader who may create is offered the grid's add-row line and the Import button composed beside it                                                                         | ✅     |
| APP-PAGES-DATATABLE-056                                                                | A role without the table's `create` permission is not offered the add-row line                                                                                              | ✅     |
| APP-PAGES-DATATABLE-067                                                                | A create grant given to a group offers that group's members the add-row line                                                                                                | ✅     |
| APP-PAGES-DATATABLE-068                                                                | A table that grants read but declares no create grant does not offer the add-row line to a signed-in role                                                                   | ✅     |
| APP-PAGES-DATATABLE-069                                                                | An app with no auth configured still offers the add-row line: the full-access default survives                                                                              | ✅     |
| APP-PAGES-DATATABLE-TOOLBAR-CREATE-REGRESSION                                          | The grid's create affordance is offered when the role may create, gated when it may not, and withheld by default when no `create` grant is declared                         | ✅     |
| APP-PAGES-DATATABLE-087                                                                | An anonymous visitor on a public grid that only editors may create in is shown no add-row line and no Import button, and a create is refused                                | ✅     |
| APP-PAGES-DATATABLE-088                                                                | A signed-in member without the create grant is shown no add-row line and no Import button, and a create is refused                                                          | ✅     |
| APP-PAGES-DATATABLE-089                                                                | An admin on the same public grid is offered the add-row line and the Import button, and the create succeeds                                                                 | ✅     |
| APP-PAGES-DATATABLE-090                                                                | A table whose create grant is all offers the add-row line and the Import button to a signed-in member, and the create succeeds                                              | ✅     |
| APP-PAGES-DATATABLE-091                                                                | The page an anonymous visitor receives says the grid may not create, and carries neither the add-row line nor the Import button                                             | ✅     |
| APP-PAGES-DATATABLE-VISITOR-CREATE-REGRESSION                                          | A visitor who cannot create is shown nothing to create with, and one who can is shown all of it                                                                             | [ ]    |
| APP-PAGES-DATATABLE-100                                                                | A grid declared `readOnly` offers an admin no add-row line and no editable cell, is still narrowed by a search box composed beside it, and leaves the records API unchanged | ✅     |
| APP-PAGES-DATATABLE-READ-ONLY-REGRESSION                                               | An admin reads a grid declared `readOnly` without a create or edit control                                                                                                  | [ ]    |
| `-067` and `-069` keep their own split regressions (`-REGRESSION-2` / `-REGRESSION-3`) |
| rather than folding into the rollup: `-069`'s whole subject is an app with NO `auth`   |
| block, so a step inside an auth-enabled boot would exercise the wrong branch of the    |
| table above and report green for a case it never reached.                              |

The add-row line's own rule on the fields a reader may write is in the inline add row story.

### Implementation References

- **Create gate**: `src/presentation/render/resolve/data-source-modes.ts` stamps `_canCreate` into a table island's props; the add-row line reads it. The records API independently returns 404 to an unauthorized create (S1 anti-enumeration).
- **Import**: `src/domain/models/app/pages/components/action-client.ts` → `OpenImportActionSchema`, drawn only for a reader the table lets create records.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUPED-EDITING: Cell editing and row action coexistence

**As a** developer,
**I want to** put an editable cell and a row action on the same grid — grouped or flat — and have each gesture reach only the affordance it targets,
**so that** an operator can type in a cell and open a record from the same row without one silently swallowing the other.

### Overview

`US-PAGES-DATA-COMPONENTS-DATA-TABLE-003` above specifies each interaction affordance in isolation. This story owns what happens when TWO of them land on the same row: an editable cell and a row action, across the `groupBy` x `onRowClick` shape space.

The contract discriminates the row action by **target**, not by timing:

| Rule   | Contract                                                                                                                                                                                                                                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R1** | A click originating inside an EDITABLE cell does not trigger the row action; double-click there enters edit mode.                                                                                                                                                                                                                                                               |
| **R2** | Non-editable cells and row chrome keep whole-row click. A grid with no editable column opens its record from anywhere in the row.                                                                                                                                                                                                                                               |
| **R3** | A row is keyboard-reachable when `onRowClick` is configured; Enter fires the row action.                                                                                                                                                                                                                                                                                        |
| **R4** | An editable cell is keyboard-reachable; Enter (or F2) opens the editor, and that keypress does not also fire R3.                                                                                                                                                                                                                                                                |
| **R5** | `groupBy` is a RENDERING STRATEGY, not a feature switch — every rule above holds identically whether or not the grid is grouped.                                                                                                                                                                                                                                                |
| **R6** | A click originating inside an ACTIONS cell runs that action and does not fire `onRowClick`. A button is a more specific target than the row containing it, exactly as an editable cell is under R1.                                                                                                                                                                             |
| **R7** | A click whose target is inside a link (`a`) or a button within a cell follows that link or activates that control, and does not fire `onRowClick` — an `email` cell's `mailto:` link or a `phone` cell's `tel:` link opens the mail or phone client without also opening the record. Its acceptance criterion is APP-PAGES-RECORD-DETAIL-036 under the Quick-Edit Drawer story. |

### Configuration

```yaml
components:
  - type: table
    dataSource: { table: products, view: products_by_category } # R5: the view groups by category
    columns:
      - { field: name, label: Name, editable: true } # R1/R4 apply to this cell
      - { field: category, label: Category } # R2 applies to this one
    onRowClick: { action: openSheet, component: record-detail }
```

### Acceptance Criteria

| Spec ID                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Criterion                                                                                           | Status |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-057                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | A grouped grid still edits inline, persists the edit, and leaves sibling fields untouched (R5)      | ✅     |
| APP-PAGES-DATATABLE-058                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Double-clicking an editable cell edits rather than firing `onRowClick` (R1)                         | ✅     |
| APP-PAGES-DATATABLE-059                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | A grouped grid wired to a drawer both edits a cell and expands a record (R1 + R5)                   | ✅     |
| APP-PAGES-DATATABLE-060                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | A non-editable cell still fires the row action, on grids with and without editable columns (R2)     | ✅     |
| APP-PAGES-DATATABLE-061                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Editing and the row action are each reachable by keyboard, and neither triggers the other (R3 + R4) | ✅     |
| APP-PAGES-DATATABLE-077                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | A row ACTION runs its own action rather than the row navigation, and the action actually fires (R6) | ✅     |
| APP-PAGES-DATATABLE-GROUPED-EDITING-REGRESSION                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | An operator edits cells and expands records in a grouped grid                                       | ✅     |
| **Why not a debounce.** Waiting ~250 ms on every row click to see whether a second click follows taxes the common case to serve the rare one, and makes the grid's primary navigation feel broken. It is also nondeterministic: the outcome depends on how fast the user clicked, which is the kind of race that makes a suite flaky. Target discrimination costs nothing at runtime, is deterministic, and matches what a spreadsheet grid already teaches — cells are where you type, and opening a record is a different gesture. |
| **R3 and R4 add no visible element.** The existing elements are focusable: no gutter control, and nothing moves visually.                                                                                                                                                                                                                                                                                                                                                                                                            |
| `APP-PAGES-DATATABLE-060` is the **control**: a change that suppressed the row action for any grid carrying an editable column would satisfy every other criterion here while breaking navigation for every real grid.                                                                                                                                                                                                                                                                                                               |
| The `groupBy` off / `onRowClick` off corner is pinned by `APP-PAGES-DATATABLE-011` and is deliberately not re-asserted.                                                                                                                                                                                                                                                                                                                                                                                                              |

### E2E spec ID → file mapping

| Spec IDs                                                      | File                                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-057 .. -061 + -GROUPED-EDITING-REGRESSION | `specs/pages/data-components/data-table/cell-editing-and-row-action-coexistence.spec.ts` |
| APP-PAGES-DATATABLE-077                                       | `specs/pages/data-components/data-table/cell-editing-and-row-action-coexistence.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` (`groupBy`, `onRowClick`, `columns[].editable`)
- **One cell rendering for both shapes** (`src/presentation/islands/data-table/body.tsx`): a grouped row renders the same `<td>` body as a flat one (including `data-row-id` on the `<tr>`) and differs only in its grouping wrapper.
- **R1 lives at the editable cell**, not by disabling the row handler — `APP-PAGES-DATATABLE-060` is the control that fails if the row action is suppressed too broadly.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE: System read-endpoint data source

**As a** developer,
**I want to** bind a `table` to a named read endpoint (any `/api/admin/*` or system read route) instead of a declared database table,
**so that** I can render an operational, read-only directory — a run history, an audit log, a metrics list — over an existing system endpoint without first modelling it as a `tables` entry.

### Overview

The `table` `dataSource` is **discriminated**: it is either the original DB-table binding (`{ table, view?, filter?, sort? }`, cross-validated against `app.tables`) **or** a `system` read-endpoint binding (`{ system: { endpoint, ... } }`). The two forms are mutually exclusive.

When `dataSource.system` is present:

1. The grid **fetches `system.endpoint`** (merging `system.query` static params with the grid's own sort/search/filter params as the query string) instead of `/api/tables/:t/records`.
2. The `{ [rowsKey]: [...rows] }` response envelope is **normalized** to the grid's `{ records, total }` — `total = [totalKey]` when present, otherwise the rows length. Config `columns` (label + field key + cell type, including conditional status badges via `cellStyle`) render against those rows.
3. The `app.tables` column cross-validation is **skipped** — the columns describe the endpoint's envelope shape, not a declared table, so columns that are not `app.tables` fields validate successfully.
4. DB-table-only features are **gated OFF**: record CRUD writes (no create button, no inline edit, no bulk delete), saved/user views, user-preferences, realtime/SSE, and CSV import. Sort / filter / search / pagination remain **ON** — they are read-side controls that forward as endpoint query params or run client-side.

**The grid draws no control of its own.** A filter bar, a search box or an export is a page component the author places and subscribes the grid to. For a system source, the filterable-field list comes from the grid's declared `columns`, since there is no `app.tables` entry to resolve.

5. The normal `{ table, view? }` DB-table binding is unaffected.

Any Sovrium app config, the operator console included, can bind a `table` to a system read endpoint. The console's automation runs directory (`US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS`) uses it over `GET /api/admin/automations/runs`.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: runs
    path: /runs
    components:
      - type: table
        # System read-endpoint binding — mutually exclusive with `table`.
        dataSource:
          system:
            endpoint: /api/admin/automations/runs # required — the read endpoint
            rowsKey: items # array key in the response envelope (default 'items')
            idKey: id # row id key (default 'id')
            totalKey: total # optional total-count key; falls back to rows length
            query: # optional STATIC query params merged into every request
              status: failed
        # Columns describe the ENDPOINT envelope rows — they need NOT be app.tables
        # fields, because cross-validation is skipped for a system source.
        columns:
          - field: automationName
            label: Automatisation
          - field: status
            label: État
            cellStyle:
              - when: { eq: completed }
                className: bg-green-50 text-green-700
              - when: { eq: failed }
                className: bg-red-50 text-red-700
              - when: { eq: partial }
                className: bg-amber-50 text-amber-700
          - field: startedAt
            label: Démarrée
            format: datetime
          - field: durationMs
            label: Durée
            align: right
        pagination:
          pageSize: 25
        emptyMessage: Aucune exécution
```

The system source binds wherever a `table` can appear — at the top level of a page's `components`, and nested inside a `container` component's `children`:

```yaml
components:
  - type: table
    # Top-level system-source table
    dataSource:
      system:
        endpoint: /api/admin/automations/runs
        rowsKey: items
    columns:
      - field: automationName
        label: Automatisation
  - type: container
    element: div
    children:
      - type: table
        # Nested system-source table (inside a container's children)
        dataSource:
          system:
            endpoint: /api/admin/automations/runs
            rowsKey: items
            query:
              status: failed
        columns:
          - field: automationName
            label: Automatisation
          - field: status
            label: État
```

### An approval inbox

A system source is how a page shows the automation approvals waiting on the signed-in person: `GET /api/automations/approvals` answers `{ approvals: [...] }` with only the requests that person may resolve, each carrying the `approvalId` and `runId` the resolution endpoint needs, so an action column can post to it per row.

```yaml
- type: table
  props: { id: approvals-inbox }
  dataSource:
    system:
      endpoint: /api/automations/approvals
      rowsKey: approvals
      idKey: approvalId
      query: { status: pending }
  columns:
    - field: message
      label: Request
    - field: requestedAt
      label: Requested
      format: datetime
    - type: actions
      actions:
        - label: Approve
          action:
            type: fetch
            method: POST
            url: /api/automations/runs/$record.runId/approvals/$record.approvalId/approve
            onSuccess: { type: toast, message: Approved }
        - label: Reject
          action:
            type: fetch
            method: POST
            url: /api/automations/runs/$record.runId/approvals/$record.approvalId/reject
            onSuccess: { type: toast, message: Rejected }
  emptyMessage: Nothing waiting for you
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                                                                 | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-SYSTEM-001          | A system-source table whose columns are NOT app.tables fields boots successfully (column cross-validation is skipped for a system source)                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-002          | With `dataSource.system`, the grid fetches `system.endpoint` and never falls through to `/api/tables/:t/records`                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-003          | The `{ [rowsKey]: [...] }` envelope is normalized to grid rows; `total` falls back to rows length when `totalKey` is absent                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-004          | Config column `cellStyle` status badges render against endpoint rows (config columns drive cell rendering, not a table schema)                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-005          | `dataSource.system.query` static params are merged into the endpoint request                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-006          | A system-source grid offers no record-write affordances (no create button, no inline edit, no bulk delete)                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-007          | A system-source grid names no view: `view` beside `system` is refused when the config loads                                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-008          | Sort / filter / search / pagination stay ON for a system source (read-side controls that forward as endpoint query params / client-side ops)                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-009          | The existing `dataSource.table` DB-table binding still renders table rows unchanged (discriminated-union regression)                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-REGRESSION   | A system-source table validates, fetches its endpoint, normalizes the envelope, gates writes off, keeps read controls, and leaves the DB binding intact                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-010          | A system-source grid renders NO Filter, Columns, Export or Settings control of its own                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-011          | A filter bar composed beside a system-source grid renders, and the grid still paints no Export or Settings                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-012          | A system-source grid offers no Settings dialog and calls no preferences route, whatever is composed beside it                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-013          | A filter bar beside a system-source grid offers the fields it declares, and its condition narrows the endpoint request                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-REGRESSION-2 | A system-source grid paints only the toolbar controls it declared, builds no empty-table-name request, and offers its declared columns as filter fields                                                                                                                                                                                                                                   | [ ]    |
| APP-PAGES-DATATABLE-SYSTEM-014          | When the endpoint REFUSES a sort, the rows the operator was reading stay on screen with a notice, and the grid keeps its headers, its toolbar and its search box                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-015          | A column header never reports a sort the server refused: `aria-sort` stays `none` and no direction glyph appears                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-016          | An ACCEPTED sort IS adopted: the rows reorder to what the server returned and the header reports `aria-sort`. Without this, -014 and -015 are both satisfied by a grid that never sorts at all                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-REGRESSION-3 | An operator sorts a system-source grid, is refused, keeps their data, and sorts again successfully once the endpoint serves it                                                                                                                                                                                                                                                            | [ ]    |
| APP-PAGES-DATATABLE-SYSTEM-017          | A table bound to the pending approvals endpoint shows the signed-in approver the request waiting on them, and its Approve button resolves it: the run resumes and the row leaves the grid                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-REGRESSION-4 | An approver opens an approval inbox page, sees only their own request, approves it from the grid, and the inbox empties                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-018          | A system-source grid whose read fails names itself by its accessible name (`props['aria-label']`) through the same two sentences a table-bound grid uses (`Couldn’t load Automation runs.` with Retry on a failure, `Automation runs isn’t available.` with none on a 404) in the page language (`Impossible de charger Exécutions.`); a grid with no name keeps `Couldn’t load records.` | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-019          | A system-source column that names no type and no format prints an absent value (`null`, `undefined`, `''`) as the muted em-dash every typed cell draws, never a blank cell                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-SYSTEM-020          | A system-source column carrying a `cellStyle` prints an absent value as the muted em-dash too, never a blank cell: a rule that matches nothing adds nothing and takes nothing away                                                                                                                                                                                                        | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                                                                    | Spec file                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-SYSTEM-001 .. -018 + -SYSTEM-REGRESSION + -SYSTEM-REGRESSION-2 + -SYSTEM-REGRESSION-3 + -SYSTEM-REGRESSION-4 | `specs/pages/data-components/data-table/system-read-endpoint-data-source.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` → `DataTableDataSourceSchema` (the discriminated union), `DataTableDbDataSourceSchema`, `DataTableSystemSourceSchema`; `validateDataTableColumns` short-circuits to `valid` for a system source (skips `app.tables` cross-validation)
- **Data-source schema**: `src/domain/models/app/pages/components/data-source.ts` → `DataSourceSchema` (the shared component data source; `table` is optional and `system` binds a read endpoint — table-bound components still require `table`)
- **Island fetch + normalization**: the table island (`src/presentation/islands/data-table/`) branches on `dataSource.system`: fetch `system.endpoint` (+ `system.query` + read params), normalize `{ [rowsKey]: [...] }` → `{ records, total }`, and gate writes/views/prefs/realtime/CSV-import OFF
- **A console consumer**: `US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS` — `docs/user-stories/as-business-admin/admin/console/dashboard/automations-runs.md`

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-VISIBLE-WHEN: Conditional action visibility

**As a** developer,
**I want to** show an action-column button only on rows whose field value satisfies a condition,
**so that** a directory grid offers each row exactly the actions that apply to it (e.g. "Renew" only on expiring/expired rows, "Disconnect" only on connected rows) instead of the same buttons on every row.

### Overview

An action column (`type: 'actions'`) takes an optional per-action **`visibleWhen`** predicate. Because an action column has no field binding of its own, the predicate names the row **`field`** to test, then applies the **shared condition-matcher vocabulary** — the same `{ eq | neq | in | notIn | contains | gt | lt | gte | lte }` operators that field-column `cellStyle[].when` uses.

- When `visibleWhen` is present, the action renders **only** on rows whose `field` value satisfies the operator(s).
- When `visibleWhen` is **omitted**, the action renders on **every** row.

Any Sovrium app config can gate per-row action visibility. The console's data-connections directory shows "Connecter" only on disconnected `oauth2` rows and "Déconnecter" only on connected ones.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: subscriptions
    path: /subscriptions
    components:
      - type: table
        dataSource:
          table: subscriptions
        columns:
          - field: status
          - type: actions
            label: Actions
            actions:
              - label: Renouveler
                # Multi-value set membership: only renewable subscriptions.
                visibleWhen: { field: status, in: [expiring, expired] }
                action:
                  type: crud
                  operation: update
                  table: subscriptions
                  data: { status: active }
              - label: Annuler
                # Scalar equals: only an active subscription can be cancelled.
                visibleWhen: { field: status, eq: active }
                action:
                  type: crud
                  operation: update
                  table: subscriptions
                  data: { status: cancelled }
              - label: Archiver
                # Negated scalar: archive any subscription that is NOT active.
                visibleWhen: { field: status, neq: active }
                action:
                  type: crud
                  operation: delete
                  table: subscriptions
```

`visibleWhen` works wherever a `table` can appear — at the top level of a page's `components`, and nested inside a `container` component's `children`:

```yaml
components:
  - type: table
    # Top-level table: "Connecter" shows only on disconnected rows.
    dataSource:
      table: connections
    columns:
      - field: status
      - type: actions
        actions:
          - label: Connecter
            visibleWhen: { field: status, eq: disconnected }
            action:
              type: crud
              operation: update
              table: connections
              data: { status: connected }
  - type: container
    element: div
    children:
      - type: table
        # Nested table: "Déconnecter" shows only on connected rows.
        dataSource:
          table: connections
        columns:
          - field: status
          - type: actions
            actions:
              - label: Déconnecter
                visibleWhen: { field: status, eq: connected }
                action:
                  type: crud
                  operation: update
                  table: connections
                  data: { status: disconnected }
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                   | Status |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-VISIBLEWHEN-001             | `visibleWhen.in` shows the action only on rows whose field value is in the listed set; absent on every other row                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-VISIBLEWHEN-002             | `visibleWhen.eq` shows the action only on rows whose field value equals the operand; absent otherwise                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-VISIBLEWHEN-003             | `visibleWhen.neq` shows the action only on rows whose field value does NOT equal the operand                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-VISIBLEWHEN-004             | Two complementary actions on one column resolve independently per row (connect/disconnect pattern)                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-VISIBLEWHEN-REGRESSION      | User can gate per-row action visibility across in/eq/neq predicates and complementary actions (regression, dual-dialect)                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-VISIBLEWHEN-005             | `visibleWhen` with `isNotEmpty: true` shows the action only on rows whose field has a value, and `isEmpty: true` only on rows whose field is missing or an empty text, both spellings of empty alike                        | ✅     |
| APP-PAGES-DATATABLE-VISIBLEWHEN-REGRESSION-2    | Presence flags gate per-row actions whether the empty value is missing or blank                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-114                         | `rowActions.display: menu` folds a row's actions into one menu button per row, listing them as menu items in place of the inline buttons                                                                                    | ⏳     |
| APP-PAGES-DATATABLE-115                         | Choosing an action from a row's menu runs it on that row                                                                                                                                                                    | ⏳     |
| APP-PAGES-DATATABLE-116                         | In menu display a row's menu lists only the actions whose `visibleWhen` matches that row                                                                                                                                    | ⏳     |
| APP-PAGES-DATATABLE-ROW-ACTIONS-MENU-REGRESSION | An account manager renews and cancels subscriptions from the actions menu of each row                                                                                                                                       | ⏳     |
| APP-PAGES-DATATABLE-DISABLEDWHEN-001            | A row action whose `disabledWhen` holds for its row is drawn `aria-disabled` and stays focusable, its `disabledReason` shows on hover and on focus and is its accessible description, and pressing it sends nothing         | ✅     |
| APP-PAGES-DATATABLE-DISABLEDWHEN-002            | A press sent with the record reference of a row where `disabledWhen` holds is refused with 409 `ACTION_DISABLED` and the reason, while the same press on an enabled row runs with its `inputData` unchanged                 | ✅     |
| APP-PAGES-DATATABLE-DISABLEDWHEN-003            | A record reference naming a row the caller cannot read, a row that does not exist, or a control that does not run the pressed automation is answered exactly as an unknown automation is                                    | ✅     |
| APP-PAGES-DATATABLE-DISABLEDWHEN-004            | A press naming a row where the action's `visibleWhen` does not hold is answered as an unknown automation is, never with the 409 of a disabled action                                                                        | ✅     |
| APP-PAGES-DATATABLE-DISABLEDWHEN-005            | A `disabledWhen` on a field the reader may not read still disables the row action, and the record read gives the grid only the disabled control's id, never the field                                                       | ✅     |
| APP-PAGES-DATATABLE-DISABLEDWHEN-006            | On a table listed in `auth.scopeTables`, a press naming a row no grant gives the presser answers exactly as an unknown automation does, never 409, and a press on a granted row runs                                        | ✅     |
| APP-PAGES-DATATABLE-DISABLEDWHEN-007            | A press naming no record answers as an unknown automation does when every control starting it on the pages the presser may open is judged on its record, and runs when one is a plain control                               | ✅     |
| APP-PAGES-DATATABLE-DISABLEDWHEN-008            | With `rowActions.display: menu`, an action whose `disabledWhen` holds for its row is a disabled item of the row's menu, its `disabledReason` written with its label, and choosing it, by pointer or by Enter, sends nothing | ✅     |
| APP-PAGES-DATATABLE-156                         | A row delete action on a record whose `_locks` blocks delete is drawn `aria-disabled` with the lock's message as its tooltip, and deletes nothing                                                                           | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                            | Spec file                                                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| APP-PAGES-DATATABLE-VISIBLEWHEN-001 .. -005 + -REGRESSION, -REGRESSION-2 | `specs/pages/data-components/data-table/conditional-action-visibility.spec.ts` |
| APP-PAGES-DATATABLE-114 .. -116 + -ROW-ACTIONS-MENU-REGRESSION           | `specs/pages/data-components/data-table/conditional-action-visibility.spec.ts` |
| APP-PAGES-DATATABLE-DISABLEDWHEN-001 .. -008                             | `specs/pages/data-components/data-table/conditional-action-visibility.spec.ts` |
| APP-PAGES-DATATABLE-156                                                  | `specs/pages/data-components/data-table/conditional-action-visibility.spec.ts` |

### A row delete a lock rule refuses (APP-PAGES-DATATABLE-156)

A grid reads the record's `_locks.delete` (a lock rule blocking `delete` holds on it), so a paid invoice does not offer a Delete the server would refuse. The grid draws that row's `crud` delete action as a `disabledWhen` action is drawn — `aria-disabled`, focusable, the lock's message as its tooltip and accessible description — and a press deletes nothing. The server still judges every delete. The read hint carries the delete lock's reason for the grid to draw.

### Row actions disabled on some rows (APP-PAGES-DATATABLE-DISABLEDWHEN-001 … -008)

Decisions: DEC-692, DEC-693.

Hiding an action leaves the reader wondering where it went; on a project with no credit left, a "Request a call" that stays in place, greyed, with "This project has no credit left." is clearer. `disabledWhen` takes the same record grammar as `visibleWhen`, and `disabledReason` the text the reader is shown.

```yaml
- type: table
  dataSource:
    table: projects
  columns:
    - field: name
    - type: actions
      label: Actions
      actions:
        - label: Request a call
          visibleWhen: { field: status, eq: active }
          disabledWhen: { field: credit_balance, lt: 1 }
          disabledReason: This project has no credit left.
          action:
            type: automation
            name: request-call
            inputData: { project: $record.name }
```

The verdict is the server's. It reads the whole row — even a field the reader may not read — and hands the grid only which actions are disabled on it, by id, in the record's `_disabled` list; each action carries that id on the page as `data-control-id`. A press of an automation posts a record reference (`press: { table, recordId, control }`) beside its unchanged `inputData`. The server finds the action by `control` in the config, reads the row through the caller's row-level read gate, and judges `visibleWhen` (false answers 404) and then `disabledWhen` (true answers 409 with the reason). An unreadable or unknown row, or a `control` that does not run this automation, answers exactly as an unknown automation name does: the press road has no session gate, so a refusal must not tell which rows exist. That the 409 tells a reader the condition holds is one bit about a field she may not read; it is the same bit the disabled button shows her.

On a table listed in `auth.scopeTables`, the row must also be one the records API lists the presser: a member whose own role reads no field of a project reads only the projects a grant names, and a press naming any other project answers as an unknown automation, never with the 409 that would tell her the project exists and how its balance compares (`-006`).

`disabledWhen` guards the press. A press of the same automation that names no record is refused as an unknown automation when every control that starts it on the pages the presser may open is one the server judges on its record (`-007`); when one of them is a plain control — a button with no condition, a form — the press without a record still runs, and is not judged. A run started another way (the manual trigger, an MCP call, an agent) is not judged by it either; a `condition` step at the head of the automation guards every road.

In a row actions menu (`rowActions.display: menu`) the same verdict draws a disabled menu item with its reason written under its label, and choosing it sends nothing (`-008`).

### Row actions in a menu (APP-PAGES-DATATABLE-114 … -116)

Reference: shadcn/ui Data Table

shadcn/ui's Data Table puts a row's actions behind one "…" button that opens a dropdown menu; Sovrium draws them as a row of buttons by default. Both are right for different tables: three actions on a wide grid read fine inline, and six on a dense one crowd the row. `rowActions.display` on `table` takes `inline` (the default) or `menu`, governing the `type: actions` column's `actions` list. In `menu` display each row carries one button, named for its column and its row — "Actions for nadia.benali@example.com", the column label followed by the row's first field value, where shadcn/ui names every row's button "Open menu" alike — that opens the row's actions as menu items. Because it only changes where the actions are drawn, everything an action already declares — its `visibleWhen`, its confirmation, its `onSuccess` — holds in the menu exactly as on the inline buttons; `-116` pins the `visibleWhen` half, since a menu that listed every action on every row would undo this story.

A fragment of a page's `components`:

```yaml
- type: table
  dataSource:
    table: subscriptions
  rowActions:
    display: menu
  columns:
    - field: name
    - field: status
    - type: actions
      label: Actions
      actions:
        - label: Renew
          visibleWhen: { field: status, in: [expiring, expired] }
          action:
            type: crud
            operation: update
            table: subscriptions
            data: { status: active }
        - label: Cancel
          visibleWhen: { field: status, eq: active }
          action:
            type: crud
            operation: update
            table: subscriptions
            data: { status: cancelled }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `ActionColumnItemSchema.visibleWhen` (optional per-row predicate `{ field, <operators> }`), reusing the in-file shared `ConditionOperatorsSchema` vocabulary (also consumed by `CellStyleConditionSchema.when`)
- **Island render gate**: the table island (`src/presentation/islands/data-table/`) evaluates an action's `visibleWhen` against the row's `field` value and draws the button only on matching rows (omitted predicate → render on every row)

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-ACTION-CONFIRM: Crud action confirmation

**As a** developer,
**I want to** declare a `crud` action that sets `confirm: true` (and optionally `confirmMessage`) and have it ask before it runs, and then run, wherever a grid or the record sheet it opens runs it,
**so that** a delete I declared as confirmed never happens on one click.

### Overview

A `crud` action accepts `confirm: true` and `confirmMessage` inside the action itself: a prompt shown before the action runs. Every surface that runs the action honours it, a grid's row actions and bulk actions among them:

- `confirm: true` with `confirmMessage` asks in the same alert dialog an item-level `confirm` does, showing that message as written, in the page's language.
- `confirm: true` without `confirmMessage` asks with the default prompt in the page's language.
- An item-level `confirm` is unchanged, and wins when both are declared.
- A bulk action whose `crud` action asks for confirmation asks in the selection bar before deleting the selection, `{count}` filled as in an item-level prompt.
- A record sheet's footer runs a `crud` action against the record it shows once its question is answered: `delete` removes that record, closes the sheet and takes the row out of the grid behind it as a row action's delete does; `update` writes the action's `data` onto that record and the grid shows the new values. `create` makes no sense there — a footer button has no form to fill and acts on the record already open — so a sheet footer `crud` action with `operation: create` is refused when the config is read, naming the footer and what to use instead, rather than drawn as a button that does nothing. The same holds on both database engines.

### Configuration

A fragment of a French page's `components`, the shape a real editorial desk ships:

```yaml
- type: table
  dataSource:
    table: posts
    sort: [{ field: updated_at, direction: desc }]
    pagination: { pageSize: 25, style: numbered }
  columns:
    - { field: title, label: Titre }
    - type: actions
      actions:
        - label: Supprimer
          variant: destructive
          action:
            type: crud
            operation: delete
            table: posts
            confirm: true
            confirmMessage: 'Supprimer cet article ? Cette action est définitive.'
  onRowClick: { type: navigate, path: '/editor/posts/$record.id' }
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                                      | Status |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-117                           | A row action whose `crud` action sets `confirm: true` and `confirmMessage` asks in an alert dialog showing that message, as written, before anything runs                                                                                      | ✅     |
| APP-PAGES-DATATABLE-118                           | Cancelling that question closes it and deletes nothing: the row stays in the grid, no write is sent and the record is not soft-deleted                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-119                           | Confirming that question deletes the pressed row and only that row: it leaves the grid and its record is soft-deleted                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-120                           | A `crud` action that sets `confirm: true` without `confirmMessage` still asks, with a default prompt in the page's language, before it deletes                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-121                           | A `confirm` declared on the action item beside a `crud` delete keeps asking its own prompt and deletes once confirmed                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-122                           | A bulk action whose `crud` action sets `confirm: true` and `confirmMessage` asks, with `{count}` filled, before it deletes the selection                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-123                           | A record sheet's footer action whose `crud` action sets `confirm: true` and `confirmMessage` asks in an alert dialog showing that message, and cancelling sends nothing                                                                        | ✅     |
| APP-PAGES-DATATABLE-ACTION-CONFIRM-REGRESSION     | An editor deletes posts from French grids, each delete asking first whichever way its confirmation is declared                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-124                           | Confirming the question of a record sheet's footer `crud` delete deletes the record it shows, closes the sheet, and takes the row out of the grid behind it, on both database engines                                                          | ✅     |
| APP-PAGES-DATATABLE-125                           | Confirming a record sheet's footer `crud` update writes the action's `data` onto the record it shows, and the grid behind it shows the new value, on both database engines                                                                     | ✅     |
| APP-PAGES-DATATABLE-126                           | A record sheet footer `crud` action with `operation: create` is refused when the config is read, naming the footer action; the same footer with `delete` is accepted                                                                           | ✅     |
| APP-PAGES-DATATABLE-SHEET-CRUD-PENDING-REGRESSION | An editor publishes one post and deletes another from the sheet a French grid opens, each asking first, on both database engines                                                                                                               | [ ]    |
| APP-PAGES-DATATABLE-162                           | A bulk action with a `variant` is drawn as a row action of that variant and carries it as `data-variant`; a bulk action without one keeps the bar's outline button                                                                             | ✅     |
| APP-PAGES-DATATABLE-163                           | A destructive bulk action that does not delete answers its confirmation in the tone of the built-in Delete's answer; a plain one does not                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-164                           | A bulk action `variant` a row action does not take is refused when the config is read, naming the key                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-165                           | A destructive bulk action with no `confirm` asks before it runs, naming itself and the count, and is answered by its own label                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-166                           | An author's own bulk delete with no `confirm` keeps the built-in Delete's question before it deletes                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-167                           | A bulk action whose `confirm` is empty, written alone or as a `message`, is refused when the config is read, naming the action, to write the question or to remove the key; with the question written or the key removed, the config validates | ✅     |
| APP-PAGES-DATATABLE-168                           | A row action and a bulk action with an `icon` draw it before their label, hidden from assistive technology, and keep their label as their name                                                                                                 | ✅     |

> **Who asks, and icons (DEC-1841 Amendment 1).** A bulk action that deletes or is marked destructive always asks: its `confirm`, else a question in the page language. An empty `confirm` is refused (`-167`): the author writes the question, or removes the key. A row or bulk action's `icon` is drawn before its label.

### E2E spec ID → file mapping

| Spec ID range                                                    | Spec file                                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-117 .. -123 + -ACTION-CONFIRM-REGRESSION     | `specs/pages/data-components/data-table/crud-action-confirmation.spec.ts` |
| APP-PAGES-DATATABLE-124 .. -126 + -SHEET-CRUD-PENDING-REGRESSION | `specs/pages/data-components/data-table/crud-action-confirmation.spec.ts` |
| APP-PAGES-DATATABLE-162 .. -164                                  | `specs/pages/data-components/data-table/crud-action-confirmation.spec.ts` |

Criteria 117–122 pin that the grid honours the action's own confirmation (DEC-596).

Criteria 124–126 pin a record sheet's footer running a `crud` action (DEC-597): once the question of -123 is answered, the footer deletes or updates the record the sheet shows, and a footer `crud` create is refused when the config is read. Criteria 124 and 125 run each scenario on SQLite and then on PostgreSQL inside one test, so they and the main regression run on a spawned server: an in-process server cannot switch database engine.

### Bulk action weight (APP-PAGES-DATATABLE-162 to -164, DEC-1841)

A row action takes `variant` (`default`, `secondary`, `ghost`, `destructive`) and is drawn in that weight. A bulk action takes the same key, so a reader and a `design.components.table` entry can tell a destructive one apart without matching its label, which changes with the language.

- A bulk action takes `variant` from the row action's vocabulary, so an author writes the same word for the same action in both places. Its button is drawn as a row action of that variant is, and carries it as `data-variant`.
- A bulk action with `variant: destructive` answers its confirmation in the destructive tone, as the bar's built-in Delete does; a bulk action that deletes keeps that tone without it.
- Omitted, the button is the bar's outline button. The bar's own Export selected and Delete are unchanged.
- A value a row action does not take (`outline`, `link`, `fab`) is refused when the config is read.

#### Configuration

```yaml
- type: table
  dataSource: { table: invoices }
  selection: { mode: multiple }
  bulkActions:
    - label: Mark as paid
      action: { type: crud, operation: update, table: invoices, data: { status: Paid } }
    - label: Cancel invoices
      variant: destructive
      confirm: 'Cancel {count} invoices?'
      action: { type: crud, operation: update, table: invoices, data: { status: Cancelled } }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-operations.ts` → `CrudActionSchema.confirm` / `.confirmMessage`.
- **Dialog**: `src/presentation/islands/data-table/row-actions/row-confirm-dialog.tsx` — the alert dialog an item-level `confirm` already opens; the action's own request reaches it as an item prompt.
- **Sheet footer dispatch**: `src/presentation/islands/overlays/record-drawer-actions.tsx` → `dispatchDrawerAction`, which hands a `crud` action to `runDrawerCrud` in `src/presentation/islands/overlays/record-drawer-crud.ts`; the grid's own `crud` road is `src/presentation/islands/data-table/row-actions/row-action-handler.ts`.
- **Bulk action weight**: `src/domain/models/app/pages/components/component-types/data/table/bulk-actions.ts` → `DataTableBulkActionSchema.variant`; drawn by `BulkActionButton` and `ConfirmPrompt` in `src/presentation/islands/data-table/island/bulk-actions.tsx`.
- **Refusal of `operation: create`**: `src/domain/models/app/pages/action-placement-validation.ts` → `sheetFooterCreateViolations`, beside the rules that already judge an action by where it sits.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-INLINE-SELECT-EDIT: Inline select-edit action

**As a** developer,
**I want to** turn an action-column button into a per-row inline single-select editor that commits the picked value to an arbitrary endpoint,
**so that** a directory grid offers a one-click "edit this field" gesture (e.g. change a user's role) that POSTs a custom operate route — without falling back to a full edit form or the records API.

### Overview

An action-column item (`type: 'actions'`) normally renders a button that **dispatches its `action` immediately**. This capability adds an optional per-item **`editSelect`** block that turns the trigger into a per-row inline **single-select editor**:

- The trigger button (the item's `label`, e.g. "Modifier le rôle") does **not** dispatch immediately — it reveals an inline `<select>` (accessible name `editSelect.label`) of `editSelect.options`, preset to the clicked row's current `editSelect.field` value, plus a commit button (`saveLabel`, default "Enregistrer") and a cancel.
- On commit, the item's own `action` is dispatched with the **picked value overriding `$record.<field>`** — so a `fetch` body referencing `$record.<field>` resolves to the **selection** (not the row's stored value), POSTing the action's **arbitrary** `url`. Cancelling restores the button.
- The write refreshes what it changed, so the edited cell reflects the new value.

This is the generic, reusable config form of the "Modifier le rôle → Rôle select → Enregistrer → POST /api/auth/admin/set-role → refresh" gesture. It composes with a `dataSource.system` grid and reuses the `executeFetchAction` `$record.*` substitution. Unlike the field-column `editable` boolean (records-API inline cell edit, gated **off** for a system source), `editSelect` lives on an action item and targets the item's configured `action.url`.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: accounts
    path: /accounts
    components:
      - type: table
        props: { id: accounts-grid }
        # SYSTEM source: a flat-row directory read endpoint (so a `role` column
        # resolves to assertable cell text — the records API nests under `fields`).
        dataSource:
          system: { endpoint: /api/mock/accounts, rowsKey: items, idKey: id }
        columns:
          - field: email
          - field: role
          - type: actions
            actions:
              - label: Modifier le rôle
                # The inline editor: opens a <select> named "Rôle" preset to the
                # row's role; on commit the picked value overrides $record.role.
                editSelect:
                  field: role # preselects the dropdown + is overridden on commit
                  label: Rôle # accessible name of the inline <select>
                  saveLabel: Enregistrer
                  options:
                    - { value: member }
                    - { value: editor }
                    - { value: admin }
                # The commit action: POST an ARBITRARY endpoint with the picked
                # role; the grid then shows the new value.
                action:
                  type: fetch
                  url: /api/auth/admin/set-role
                  method: POST
                  body: { userId: '$record.id', role: '$record.role' } # role = the picked value
                  responseEnvelope: better-auth
                  onSuccess: { type: toast, message: Rôle mis à jour }
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-EDITSELECT-001        | The `editSelect` trigger reveals an inline `<select>` (named `editSelect.label`) preset to the clicked row's `field` value                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-EDITSELECT-002        | Committing a picked option POSTs the action's arbitrary endpoint with the picked value overriding `$record.<field>` in the body                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-EDITSELECT-REGRESSION | User can reveal the preset `<select>`, POST the picked value to a custom endpoint, and refetch the system grid (dual-dialect)                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-EDITSELECT-004        | With `editSelect.multiple: true` the editor is a multi-select (`listbox` named `editSelect.label`) preset to every value of a list field; saving overrides `$record.<field>` with the array of picked values in option order, and an empty selection sends `[]`                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-EDITSELECT-005        | The multi-select editor shows every option unclipped (up to six rows, at least 160 px wide), even on a phone at 375 px; it takes focus as it opens, and hands it back to its trigger when dismissed with Escape or saved with Enter on Save, including after the refetch; a list cell reads as chips, one per string entry, on one line: the chips that fit its column, then one « +N » chip whose accessible name lists the rest | ✅     |
| APP-PAGES-DATATABLE-EDITSELECT-006        | When the `optionsSource` resolves to no options, the editor shows the hint `No {label} to choose from` (language-resolved, `datatable.rowEditNoOptions`) and only Cancel, which holds focus; a field column holding an empty list renders the empty-cell dash                                                                                                                                                                     | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                            | Spec file                                                                  |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-EDITSELECT-001 .. -003 + -REGRESSION | `specs/pages/data-components/data-table/inline-select-edit-action.spec.ts` |
| APP-PAGES-DATATABLE-EDITSELECT-004 .. -006               | `specs/pages/data-components/data-table/inline-select-edit-action.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `ActionColumnItemSchema.editSelect` (optional `EditSelectSchema`: `{ field, label, options: [{ value, label? }], saveLabel?, multiple? }`). `multiple` edits a list field: a `<select multiple>` preset to the row's array, committing the picked array.
- **Island editor**: the table action cell (`src/presentation/islands/data-table/row-actions/action-button.tsx`) reveals the inline `<select>` on the trigger click and, on commit, dispatches the item `action` through the shared row-action handler with `editSelect.field` overridden by the picked value
- **Shared dispatch**: `src/presentation/islands/runtime/action-executor.ts` → `executeFetchAction` (the `$record.<field>` body substitution, then `applyFetchSuccessEffects`)

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-VALUE-LABELS: Column value labels

**As a** developer,
**I want to** render friendly labels for known raw cell values without mutating the data,
**so that** an enum column (status/plan/type) reads as humanized/localized text in the grid while the record value and the API contract stay exactly as the endpoint serves them.

### Overview

A field column renders raw record values verbatim. `cellStyle` can color a cell but cannot **relabel** it. This capability adds an optional **`valueLabels`** map on a field column — raw value (key) → friendly label (value) — applied at **render time only**:

- A mapped raw value renders its friendly label instead of the raw value.
- The substitution is **render-only**: the underlying record value and the records API / read-endpoint payload are **unchanged** (the friendly label never appears in the API). This is the whole point — the live system read endpoints are `.strict()` and their API specs assert the **raw** enum, so the humanization **must** be a column-render concern, not server-side localization.
- A raw value with **no** mapping renders **verbatim** (passthrough fallback).
- On a single-select, multi-select or status field the mapping changes the **words, not the badge**: the mapped label is drawn inside the option's chip, in the option's colour, and an unmapped value falls back to the option's own `label` rather than to the stored value (`-004`).

Any Sovrium app config can humanize enum columns. The console's data-connections directory renders `oauth2 → OAuth2` and `connected → Connecté` over the raw connection-status endpoint.

### Configuration

```yaml
columns:
  - field: plan
    label: Forfait
    # Maps free/pro — `enterprise` has no entry, so it renders verbatim (fallback).
    valueLabels: { free: Gratuit, pro: Pro }
  - field: status
    label: Statut
    valueLabels:
      active: Actif
      expiring: Bientôt expiré
      expired: Expiré
      cancelled: Annulé
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                               | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-VALUELABELS-001          | A mapped raw value renders its friendly label instead of the raw value                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-VALUELABELS-002          | The relabel is render-only: the record value and the records API payload stay raw (label never leaks to the API)                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-VALUELABELS-003          | An unmapped value renders verbatim (passthrough fallback); a second column maps independently                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-VALUELABELS-REGRESSION   | Mapped values relabel at render time, the API payload stays raw, and unmapped values pass through (regression, dual-dialect)                                                                                            | ✅     |
| APP-PAGES-DATATABLE-VALUELABELS-004          | On a coloured option field, a mapped label is drawn inside the option's chip in its colour, and an unmapped value shows the option's own `label`                                                                        | ✅     |
| APP-PAGES-DATATABLE-VALUELABELS-REGRESSION-2 | A reviewer reads a relabelled status inside its coloured chip                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-VALUELABELS-005          | On a text or text-formula column drawn as a chip (`badgeForm`), a mapped label stays inside the chip and keeps the tone its `cellStyle` gives the stored value; an unmatched value is a chip with its label and no tone | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                            | Spec file                                                            |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-VALUELABELS-001 .. -005 + -REGRESSION, -REGRESSION-2 | `specs/pages/data-components/data-table/column-value-labels.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `FieldColumnSchema.valueLabels` (optional `Record<string, string>` raw-value → label map)
- **Island render map**: the table island (`src/presentation/islands/data-table/`) substitutes the raw value with `valueLabels[value]` when present and falls back to the raw value otherwise — applied to the displayed text only, never to the record value or the API request/response
- **The chip survives the relabel** (`-004`): on an option field, `renderValueCell` in `src/presentation/islands/data-table/formatting.tsx` hands the mapped label to the chip renderer as its display text (`withValueLabelOptions`, `src/presentation/islands/data-table/value-label-options.ts`), and the paint stays resolved from the stored value. A value the map leaves out reads its option's own label.
- **A text chip survives the relabel too** (`-005`): on a column that is not an option field, the `valueLabels` branch of `renderValueCell` (`src/presentation/islands/data-table/cells/value-cell.tsx`) returns the label as plain text before the text chip (`textCellContent`, `src/presentation/islands/data-table/text-chip-cell.tsx`) is drawn. The label is the chip's words; the tone stays matched against the stored value.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-OAUTH-ACTION: OAuth action mode

**As a** developer,
**I want to** wire an action-column button that fetches an authorize endpoint and then sends the browser to the provider URL that endpoint returns,
**so that** a directory grid can start an OAuth connect flow from a single declarative `fetch` action — without a bespoke island — for any row (e.g. "Connect" on an integrations row).

### Overview

A `type: 'fetch'` action defaults to a fire-and-display `fetch()` + toast. The optional **`mode`** field (`FetchActionModeSchema`) selects a different dispatch; **`mode: 'oauth'`** is the fetch-**then**-redirect gesture — distinct from `mode: 'navigate'`, which sends the browser STRAIGHT to a static `url`:

1. **FETCH** the action's `url` (with `$record.<field>` resolved against the clicked row) — an authorize endpoint that returns the provider consent URL as DATA in its JSON body (a real authorize endpoint generates it server-side with CSRF state + PKCE, so the destination is NOT known client-side — which is exactly why a fetch is required).
2. **READ** that URL from the response at **`redirectKey`** (default `'url'`).
3. **NAVIGATE** the browser to it, so the provider's consent screen opens.

**`callbackPath`** is the path the provider returns to after consent — config metadata (the registered `redirect_uri`); it drives no client navigation of its own.

Any Sovrium app config can express a fetch-then-redirect OAuth gesture from a table actions column. The console's connections directory uses it ("Connecter" authorizes an `oauth2` connection by `POST …/:id/authorize` → `{ authorizationUrl }` → navigate); the specs here prove it with a plain app over the generic records read endpoint, whose JSON exposes each field at the top level so `redirectKey: '<field_name>'` reads a record field as the destination.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: integrations
    path: /integrations
    components:
      - type: table
        dataSource:
          table: integrations
        columns:
          - field: name
            label: Service
          - type: actions
            label: Actions
            actions:
              - label: Connect
                action:
                  type: fetch
                  mode: oauth
                  # `$record.id` resolves to the clicked row — the fetch targets
                  # that row's authorize record.
                  url: /api/tables/integrations/records/$record.id
                  method: GET
                  # Read the provider URL from this response field.
                  # Omit to use the default key, `url`.
                  redirectKey: authorize_url
                  # The provider's registered redirect_uri (config metadata).
                  callbackPath: /api/integrations/$record.name/callback
```

The console's connections directory wires the SAME action against the real authorize endpoint:

```yaml
- label: Connecter
  action:
    type: fetch
    mode: oauth
    url: /api/admin/connections/$record.id/authorize
    method: POST
    redirectKey: authorizationUrl
    callbackPath: /api/admin/connections/$record.name/callback
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                 | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-OAUTH-001        | An oauth-mode action fetches the authorize endpoint, then navigates the browser to the URL read from the response at `redirectKey`                                                                                        | ✅     |
| APP-PAGES-DATATABLE-OAUTH-002        | `$record.id` in the action `url` resolves to the clicked row, so the fetch (and resulting redirect) targets THAT row                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-OAUTH-003        | `redirectKey` defaults to `'url'` when omitted (reads `response.url`, not another field)                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-OAUTH-004        | A refused authorize request (a 4xx or 5xx answer, a network error, or no address to follow) runs the action's `onError`, whose message can quote the refused answer as `$response.<field>`; the browser stays on the page | ✅     |
| APP-PAGES-DATATABLE-OAUTH-REGRESSION | An oauth action fetches its authorize endpoint, resolves `$record` per row, and redirects via the configured (and default) `redirectKey` (regression, dual-dialect)                                                       | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                       | Spec file                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------ |
| APP-PAGES-DATATABLE-OAUTH-001 .. -004 + -REGRESSION | `specs/pages/data-components/data-table/oauth-action-mode.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `FetchActionSchema` (`mode`, `redirectKey`, `callbackPath`) + `FetchActionModeSchema` (`'oauth'`)
- **Action executor**: the `oauth` branch of `src/presentation/islands/runtime/action-executor.ts` → `executeFetchAction` resolves `$record.*` in the `url` (as the `navigate`/`download` modes do), credentialed-`fetch`es the authorize endpoint, reads the provider URL from the response body at `redirectKey` (default `'url'`), and navigates the browser to it
- **Host wiring**: the table actions column routes a `type: 'fetch'` action through `executeFetchAction` via `src/presentation/islands/data-table/row-actions/row-action-handler.ts` (threading the clicked `record` for `$record.*` substitution)

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-RELATIVE-TIME: Column relative-time

**As a** developer,
**I want to** render a date column as a signed, locale-aware "time from now" (a future date as "dans N j", a past date as "il y a N j"),
**so that** a forward-looking countdown column — e.g. a grace-window "scheduled erasure" date — reads as a human relative offset in the page locale, which the past-only English `relative-date` cannot express.

### Overview

`format: 'relative-date'` only ever renders **past** offsets in **English** ("today" / "2 days ago"). **`format: 'relative-time'`** is its bidirectional counterpart:

- A **future** date renders forward as **"dans N j"** (fr) / "in N days" (en).
- A **past** date renders backward as **"il y a N j"** / "N days ago".
- The text is rendered in the **page locale** (`meta.lang`), so the same config reads correctly per app, through `Intl.RelativeTimeFormat(<page locale>, …)`.

Any Sovrium app config can render a forward-looking date column, such as a grace countdown ("Effacement prévu | dans N j") over a `scheduledErasureAt`.

### Configuration

```yaml
columns:
  - field: title
    label: Rappel
  - field: due_at
    label: Échéance
    # Signed, locale-aware: a future date → "dans N j", a past date → "il y a N j".
    format: relative-time
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                           | Status |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-RELATIVE-TIME-001          | A future date in a `relative-time` column renders forward as "dans N j" (the direction `relative-date` cannot)                      | ✅     |
| APP-PAGES-DATATABLE-RELATIVE-TIME-002          | A past date in the same column renders backward as "il y a N j" (bidirectional, not a French rename of `relative-date`)             | ✅     |
| APP-PAGES-DATATABLE-RELATIVE-TIME-REGRESSION   | A `relative-time` column renders a future date forward and a past date backward in the page locale (regression, dual-dialect)       | ✅     |
| APP-PAGES-DATATABLE-RELATIVE-TIME-003          | A past instant reads in the largest whole unit: "now" under a minute, then minutes, hours, "yesterday" and days, never "0 days ago" | ✅     |
| APP-PAGES-DATATABLE-RELATIVE-TIME-004          | A future instant reads forward in the same units: in minutes, in hours, "tomorrow", then in days                                    | ✅     |
| APP-PAGES-DATATABLE-RELATIVE-TIME-REGRESSION-2 | An operator reads how long ago each event happened, and how soon the next one is, to the minute (split regression)                  | ✅     |

### Sub-day offsets (`-003`, `-004`, DEC-466)

The format picks the largest unit that keeps the number whole — under a minute "now", then minutes, hours, and days — and names the neighbouring day ("yesterday", "tomorrow"). The phrasing is `Intl.RelativeTimeFormat(<page language>, { style: 'short', numeric: 'auto' })`: "5 min. ago", "3 hr. ago" in English, « il y a 5 min », « il y a 3 h », « hier » in French. `Intl` writes every word in every language, so no string joins the engine's catalogue; "now" (« maintenant ») is `Intl`'s own word for a zero offset. Pointer: `formatRelativeTime` in `src/domain/models/app/tables/cell-value-format.ts`.

### E2E spec ID → file mapping

| Spec ID range                                                              | Spec file                                                             |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-RELATIVE-TIME-001 .. -004 + -REGRESSION, -REGRESSION-2 | `specs/pages/data-components/data-table/column-relative-time.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `ColumnFormatSchema` (`'relative-time'`)
- **Island formatter**: `src/presentation/islands/data-table/formatting.tsx` → `formatCellValue`, with the page locale threaded to the cell renderer

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-NO-MATCH: No-match status

**As a** developer,
**I want to** show a distinct, query-echoing "no match" status when a search/filter matches nothing (separate from the zero-record empty state),
**so that** a user who searched a non-empty grid down to nothing sees a calm "no results for «X»" message that names what they searched — not the same undifferentiated "no records" copy.

### Overview

A grid with no row can mean two things: the dataset is empty (zero records), or a search/filter matched nothing. The optional **`noMatchMessage`** keeps the two states distinct:

- When a client-side search/filter reduces a **non-empty** dataset to **zero** rows (the **no-match** state), the grid renders `noMatchMessage` in an `aria-live` **`role="status"`** region — the correct, dynamic use of a polite live region: the result of typing is announced to assistive tech.
- A **`{query}`** token in `noMatchMessage` is substituted with the active search string, so the no-match status **echoes** what was searched.
- The zero-record **empty** state shows `emptyMessage` in a plain cell (NOT a `role="status"`, NOT a query echo).
- When `noMatchMessage` is **omitted**, a filtered-to-zero grid falls back to `emptyMessage`.

`role="status"` here is **correct** ARIA — a dynamic, debounced "no results" announcement is exactly what a polite live region is for. (Contrast a static per-cell status pill, where `role="status"` would be wrong: that is tabular data, announced by the table/cell semantics, not a live-region status message.)

### Configuration

```yaml
# The search box is a `search-input` beside the grid, publishing `q` on the
# grid's channel: { type: search-input, placeholder: Rechercher un produit,
# publishes: { bindTo: products, param: q } }
type: table
dataSource:
  table: products
  bindTo: products
  sharedFilter: {}
columns:
  - field: name
    label: Produit
# Two distinct messages: the calm zero-record empty state, and the
# query-echoing no-match status (the `{query}` token = the live search string).
emptyMessage: Aucun produit pour le moment
noMatchMessage: Aucun produit ne correspond à « {query} »
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                            | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-NO-MATCH-001          | A search matching no row shows a `role="status"` no-match message that echoes the query (dataset non-empty)                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-NO-MATCH-002          | A genuinely empty dataset shows `emptyMessage` in a plain cell, with no `role="status"` and no query echo (distinct from no-match)                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-NO-MATCH-003          | The no-match status is transient: clearing the search dismisses it and restores the rows                                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-NO-MATCH-REGRESSION   | A no-match search shows a query-echoing status, the empty state stays distinct, and clearing the search restores the rows (regression, dual-dialect)                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-NO-MATCH-004          | A grid over a read endpoint that does not apply the published search term (its answer carries no `appliedQuery`) narrows its rendered rows in the browser, and clearing the term restores them                                                                       | ✅     |
| APP-PAGES-DATATABLE-NO-MATCH-005          | A term that leaves no row in such a grid shows the query-echoing `noMatchMessage` status, not the empty message                                                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-NO-MATCH-REGRESSION-2 | An operator searches a register read from an endpoint that does not search, and the grid narrows in the browser                                                                                                                                                      | ⏳     |
| APP-PAGES-DATATABLE-NO-MATCH-006          | A `select` publishing a filter condition (`publishes: { bindTo, field, operator }`) narrows a grid over a read endpoint that does not apply it to the rows that satisfy the condition, together with the search term, and its empty choice restores every row        | ✅     |
| APP-PAGES-DATATABLE-NO-MATCH-007          | A grid with no rows draws its `emptyDescription` as a guidance line under its `emptyMessage`                                                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-NO-MATCH-008          | A grid placed inside a section draws, while it has no row, one compact empty state that starts on its left edge and no header row; a grid that is the page itself keeps its header row over its empty state, and both draw the header and the rows once a row exists | ✅     |

### A grid that narrows in the browser (-004 .. -006)

A page's `search-input` publishes `q` on the grid's channel and the grid sends
it with every read. A records-API grid and most read endpoints apply it and say
so with `appliedQuery` in their answer. An endpoint that does not search omits
the key, and the grid then narrows the rows it holds, matching the term against
the rendered columns. The no-match status follows the same rule wherever the
narrowing happened.

A filter CONDITION follows the same rule (-006). A `select` declaring
`publishes: { bindTo, field, operator }` publishes `field operator value` on the
channel rather than a parameter, and the grid sends it as a filter. When the
grid's source holds the whole result set and does not apply filters, the grid
tests each row it holds against every published condition, and against the
search term, and keeps the rows that satisfy all of them. Returning the select
to its empty choice withdraws its condition and the rows come back.

### E2E spec ID → file mapping

| Spec ID range                                                         | Spec file                                                        |
| --------------------------------------------------------------------- | ---------------------------------------------------------------- |
| APP-PAGES-DATATABLE-NO-MATCH-001 .. -006 + -REGRESSION, -REGRESSION-2 | `specs/pages/data-components/data-table/no-match-status.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` → `DataTableSchema.noMatchMessage` (optional string, sibling of `emptyMessage`; supports a `{query}` token)
- **Island empty/no-match render**: the table body (`src/presentation/islands/data-table/body.tsx` → `TableBodyRows`) distinguishes the two zero-row states. When the FILTERED rows are zero but the loaded `records` are non-empty AND a search/filter is active, it renders `noMatchMessage` (with `{query}` substituted by the active search) inside a `role="status"` live region; when the loaded `records` are themselves empty, it renders the plain `emptyMessage` cell

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-SERVER-SEARCH: Server-side search

**As a** developer,
**I want to** have the search box above a grid searched by the SERVER and by nobody else,
**so that** a record the server matched is not silently discarded by the browser for the sole reason that the field it matched on is not one of the columns I chose to display.

### Overview

Two layers can filter a grid — the records route (`?q=`) and TanStack's in-memory `globalFilter` — and **exactly one must**. Both failure modes are wrong-answer bugs in opposite directions: filter neither and the box is inert; filter both and the server's matches are dropped on arrival.

The island decides from the response's own declaration, read by **key presence**:

The records route emits `appliedQuery` and `fetchTableRecords` (`use-data-table-query.ts`) reads it, so a DB-table grid never narrows a page the server has already narrowed.

A second narrowing would not be symmetrical with the first: it sees only the columns the grid RENDERS, because a field absent from `columns` never becomes a TanStack column at all (`columns.tsx` → `buildColumns`: an explicit `columnConfig` REPLACES the auto-generated set). A grid showing a human-readable name while the table also stores a reference the operator types into the search box is the ordinary shape (an order number behind a customer name, a slug behind a title).

**The second filter is a pure NARROWING** of a set the server already produced, so leaving it off can only keep rows the server matched — never introduce one it did not. The one branch that does not search — the trash view, where `handleListTrash` discards `?q=` — opts out per RESPONSE by omitting `appliedQuery`, which is the whole purpose of the contract's third state (`API-TABLES-RECORDS-LIST-042`).

The box is not the grid's own: it is a `search-input` on the page publishing the query as `q` on the channel the grid subscribes to. The query reaches the records route as `?q=`, and the grid renders what the server matched without narrowing it a second time.

### Configuration

```yaml
components:
  - type: search-input
    placeholder: Search products
    publishes: { bindTo: products, param: q }
  - type: table
    dataSource: { table: products, bindTo: products, sharedFilter: {} }
    # ONE column against TWO searchable fields: `sku` is searched by the server
    # and rendered by nobody. That asymmetry is ordinary config.
    columns:
      - field: name
        label: Product
    pagination:
      pageSize: 10
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                         | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-SERVER-SEARCH-001        | A term the server matches on a field the grid does NOT render as a column reaches the DOM, and only that row does                 | ✅     |
| APP-PAGES-DATATABLE-SERVER-SEARCH-002        | A term matching the RENDERED column still finds a record living beyond the first page                                             | ✅     |
| APP-PAGES-DATATABLE-SERVER-SEARCH-003        | Clearing the search box restores the unfiltered first page rather than blanking the grid (the `appliedQuery: null` control)       | ✅     |
| APP-PAGES-DATATABLE-SERVER-SEARCH-004        | A term matching no record renders no rows, the honesty control that stops "stop filtering" from passing `-001` vacuously          | ✅     |
| APP-PAGES-DATATABLE-SERVER-SEARCH-REGRESSION | An operator searches a grid by a value it does not display, finds it, and clears the box again                                    | ✅     |
| APP-PAGES-DATATABLE-SERVER-SEARCH-005        | A word typed at a normal pace in the search box above a grid costs the records route exactly one request, carrying the whole word | ✅     |
| APP-PAGES-DATATABLE-SERVER-SEARCH-006        | A pasted term is searched at once, without waiting for the pause a typed word waits for                                           | ✅     |
| APP-PAGES-DATATABLE-SERVER-SEARCH-007        | Pressing Enter searches at once, and the pause the typing started sends no second request for the same term when it runs out      | ✅     |
| APP-PAGES-DATATABLE-SERVER-SEARCH-008        | While a typed term waits for its pause, a grid that loads more rows on demand appends no further page of unfiltered rows          | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                               | Spec file                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-SERVER-SEARCH-001 .. -008 + -REGRESSION | `specs/pages/data-components/data-table/server-side-search.spec.ts` |

### Implementation References

- **API schema**: `src/domain/models/api/tables/tables.ts` → `listRecordsResponseSchema.appliedQuery`, importing the shared `appliedQuerySchema` from `src/domain/models/api/search-term.ts` rather than restating it. `runEffect` validates the program's output against this schema, which strips unknown keys.
- **Route emission**: `src/presentation/api/tables/record-read-handlers.ts` — the list branch emits the trimmed term (or `null`); `EMPTY_LIST_RESPONSE` (`row-level-read-helpers.ts`) emits `null`; `handleListTrash` emits NOTHING. Wire assertions: `API-TABLES-RECORDS-LIST-040..042`.
- **Client forwarding**: `src/presentation/islands/data-table/use-data-table-query.ts` → `fetchTableRecords` forwards `appliedQuery` into `DataTableFetchResult` using the SAME key-presence read the system-source path uses (`use-system-source-fetch.ts` → `'appliedQuery' in json`), never a truthiness check — `null` is a real answer and `?? undefined` would collapse it into "this route does not search".
- **Consumer**: `use-island-setup.ts` + `use-table.ts`.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-OPTION-COLORS: Option colors

**As a** developer,
**I want to** declare a colour on a `status` / `single-select` / `multi-select` option and have the grid paint it,
**so that** a workflow state or category is scannable at a glance in my own app's vocabulary — without the platform choosing the palette for me, and without shipping an unreadable chip to my users.

### Overview

Colour on a record value is the **app author's datum**, not platform ornament, so it sits outside the monochrome rule that governs chrome ([ADR-024 A7](../../../../architecture/decisions/024-restraint-as-the-design-default.md) ruling 1). The three selection field types share one option grammar, so `color` is spelled identically on all of them.

Four properties define the behaviour:

- **The declared hex is painted**, and distinct declarations render distinctly.
- **Derive, don't clamp** (ruling 3). Contrast is a property of a _pair_ and the platform owns exactly one half of it. The author's hex renders **as declared**; Sovrium computes the companions — a foreground meeting **WCAG AA 4.5:1** against that fill, plus a border so a pale chip stays delimited against a pale surface. Rejecting a valid hex would be a hard failure over a cosmetic problem, and silently shifting the hue is prescription under another name. Deriving is the only option that honours the author's choice while protecting the end user, who never consented to an unreadable chip.
- **The hex is a fill, never text** (ruling 4). An option carries one colour for both schemes: `design.darkColors` gives design tokens a dark value, never an option, so the one hex must survive both surfaces. A hue used as text is unreadable in one mode; used as a fill with a derived foreground it is self-contained in both.
- **The default is unchanged** (ruling 5). An option declaring no `color` renders as a neutral chip — this is an opt-in, not a repaint.

#### The same contract on record views (`colorField`)

A7 ruling 1 names the record views in the same breath as the grid chip — "a kanban column keyed by its grouping field, **a calendar or timeline item coloured by a field (`colorField`)**" — so `colorField` is governed by the identical rule, and ruling 3's derive-and-pair is platform behaviour that cannot differ per component.

`colorField` is declared on four surfaces: `kanban.colorField`, `kanban.card.colorField`, `calendar.colorField` and `display/timeline.colorField`. An author who writes `options: [{ value: urgent, color: '#DC2626' }]` and sets `colorField: status` gets that colour on each of them.

Two properties join the four above for these surfaces:

- **Declared colours win; the palette is the fallback.** The field's option colours resolve first; the existing palette is used only for a `colorField` pointing at a field that declares none — so a plain text field still gets a stable colour, unchanged (-011).
- **A colour is a function of the value, never of the view.** The same value paints the same colour regardless of which other records are on screen (-012).

##### Kanban is deliberately asymmetric — restore what was there, do not invent what wasn't

Calendar and timeline get a **fallback palette** for a `colorField` naming an uncoloured field; kanban gets an **empty** one and keeps its monochrome card. That asymmetry is the rule, not an oversight.

Calendar and timeline paint a hue per value in every case; a kanban card does not, so handing it a palette would invent appearance the author never asked for. An opt-in that repaints the surfaces which declined it is not an opt-in. The same reasoning excludes a zero-config default hue on the timeline (-013).

#### The same contract on grid rows (`rowColorField`)

`rowColorField` is the grid's spelling of the same key — the fourth surface in the family, reading the same declarations through the same resolver. A row's fill is a function of **its own value** and of nothing else on screen.

Per the rule just above, the grid gets **no fallback palette**: a `rowColorField` naming a field whose options declare no colour paints nothing (-016). Only a declaration paints.

#### Chrome survives a filled row

A7 ruling 1 names row selection as **chrome**, so an author's datum must not silently erase it. Painting a row raises a collision the record views never had: a card, an event and a bar each own their whole surface, but a grid row is _also_ where the platform draws striping, hover and selection.

An unfilled row draws all three as a plain background utility on `<tr>`.

So, on a row that carries an author fill — **and only on such a row**:

- the author's colour takes the **row fill**;
- **selection and hover move to a non-fill channel** so they stay legible over any declared hue instead of fighting it, and the row checkbox keeps carrying selection;
- **`striped` is suppressed**, because two competing fills on one row are unreadable. (Note striping is already arbitrary under grouping: the stripe index restarts per group, so the same record stripes differently depending on which group it lands in.);
- the fill gets an **AA 4.5:1 derived foreground**, from the same derivation the chips and the record views use.

**The scoping is the point.** A row with no fill — including an empty-valued row in a grid that _does_ declare `rowColorField` (-019) — keeps the grid's own striping, hover and selection, so no app changes appearance unless it opts in. The cost is two selection treatments, which is accepted: one treatment that is legible over an arbitrary hue, and the grid's own for everything else. -020 is the control that holds the second one still.

#### Every cell of a filled row stays readable (-024..-031)

The contract:

- **Every text and meaningful mark drawn on a filled row's fill takes the fill's derived foreground**, whatever the field type: 4.5:1 for text (WCAG 1.4.3), and the same colour for icons, which therefore clears the 3:1 a non-text mark needs (1.4.11). There is no quieter tone on a fill: a muted grey cannot hold 4.5:1 against an arbitrary hex in both modes, so the row number, the empty-value dash and every secondary value read in the derived foreground too.
- **Links keep their underline**, so the colour is never the only thing marking them.
- **Anything with its own surface keeps it**: an option chip (its own fill and derived foreground), a linked-record pill, a user chip, a control (checkbox, menu button, editor). Its text is held to 4.5:1 against that surface, not against the row.
- **Any hex works**: the derived foreground is the higher-contrast of black and white, which never drops below 4.58:1 for any `#rrggbb`, so an operator's custom colour needs no check of its own.
- **A row without a fill is untouched** (-030).

### Configuration

```yaml
fields:
  - name: order_status
    type: status
    options:
      - { value: pending, color: '#6B7280' }
      - { value: shipped, color: '#16A34A' }
  - name: priority
    type: single-select # `color` is spelled the same on all three types
    options:
      - { value: low, color: '#FDE68A' }
      - { value: high, color: '#1E3A8A' }
  - name: fulfilment
    type: status # no `color` declared — renders as a neutral chip
    options: [{ value: queued }, { value: done }]
```

The record views reference that same field by name — the colour lives on the field's
options, never on the component:

```yaml
components:
  - type: kanban
    kanbanGroupBy: { field: fulfilment }
    card:
      colorField: order_status # cards paint '#6B7280' / '#16A34A'
  - type: event-calendar
    dateField: ships_at
    colorField: order_status # top-level: the spelling the island reads
  - type: timeline
    props:
      startField: ships_at
      colorField: order_status
```

And the grid's spelling — the same field, filling whole rows:

```yaml
- type: table
  dataSource: { table: orders }
  striped: true # honoured, but not on a row that carries a fill
  selection: { mode: multiple }
  rowColorField: order_status # rows paint '#6B7280' / '#16A34A'
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                         | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-OPTIONCOLORS-001          | Five distinctly-coloured status options paint five distinct fills                                                                                 | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-002          | A single-select option colour paints its chip fill                                                                                                | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-003          | Each multi-select chip paints its own option colour                                                                                               | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-004          | The platform derives an AA (4.5:1) foreground and a delimiting border rather than clamping the declared hue                                       | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-005          | The declared hex is a fill and never the text colour, on both light and dark surfaces                                                             | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-006          | An option declaring no colour is not repainted                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-007          | A kanban card paints the declared option colour of its `colorField` value                                                                         | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-008          | A calendar event paints the declared option colour of its `colorField` value                                                                      | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-009          | A timeline bar paints the declared option colour of its `colorField` value                                                                        | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-010          | Record views derive an AA (4.5:1) foreground against the declared fill rather than assuming one                                                   | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-011          | A `colorField` whose options declare no colour still colours its record views, distinct values distinctly                                         | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-012          | A value keeps the same colour when the record set around it changes                                                                               | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-013          | A kanban card stays monochrome for an uncoloured `colorField` while calendar and timeline fall back                                               | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-014          | `rowColorField` paints each row the declared option colour of its own value                                                                       | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-015          | A filled row derives an AA (4.5:1) foreground against the declared fill                                                                           | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-016          | A `rowColorField` whose options declare no colour fills nothing: the grid invents no hue                                                          | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-017          | A selected filled row keeps the author's fill, gains a visible non-fill mark, and stays announced                                                 | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-018          | Hovering a filled row does not erase the author's fill, and still gives visible feedback                                                          | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-019          | Striping is suppressed on filled rows only: an unfilled row in the same grid still stripes                                                        | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-020          | A grid declaring no `rowColorField` keeps the default striping, hover and selection                                                               | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-REGRESSION   | Declared colours paint as fills across all three selection types, with derived AA foregrounds, both surfaces                                      | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-021          | A single-select cell shows the option's `label`, never the stored value, drawn in the option's colour                                             | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-022          | Each multi-select chip shows its option's `label`, never the stored value, in that option's colour                                                | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-023          | An option `label` written as a `$t:` key is shown translated into the page language, in the option's colour                                       | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-REGRESSION-4 | A reader sees every option chip by its label, translated, in its colour, and never the stored value                                               | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-024          | The row number of a filled row reads at 4.5:1 or better against the fill, in light and dark mode                                                  | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-025          | An empty value and a colour field written in a quiet tone stay readable on a filled row                                                           | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-026          | A link in a filled row (url, email, phone) reads at 4.5:1 against the fill and stays underlined                                                   | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-027          | A formula and a duration in a filled row read at 4.5:1 against the fill, in light and dark mode                                                   | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-028          | The marks in a filled row (checkbox tick and cross, rating stars, expand toggle) stand out from the fill                                          | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-029          | A chip, a linked record and a user in a filled row keep their own surface and read at 4.5:1 on it                                                 | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-030          | A row with no fill in a coloured grid draws what the same row draws in a grid with no `rowColorField`                                             | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-031          | An accessibility scan of a filled grid finds no colour-contrast violation, in light and dark mode                                                 | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-032          | An outlined chip in a filled row has no surface of its own: its label takes the row colour, at 4.5:1                                              | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-033          | A value shown through a column format (currency, duration) in a filled row reads at 4.5:1, light and dark mode                                    | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-034          | Options with no colour of their own take the app's `chart-1`, `chart-2`, … in option order, on a calendar and a timeline                          | ✅     |
| APP-PAGES-DATATABLE-OPTIONCOLORS-035          | A reader who may not read a calendar's or a timeline's `colorField` receives none of its options, and its events and bars take one neutral colour | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                             | Spec file                                                      |
| ------------------------------------------------------------------------- | -------------------------------------------------------------- |
| APP-PAGES-DATATABLE-OPTIONCOLORS-001 .. -035 + -REGRESSION, -REGRESSION-4 | `specs/pages/data-components/data-table/option-colors.spec.ts` |

The regression is split into parallel siblings: `-REGRESSION` covers the grid chips (-001..-006) and
carries the option labels (-021..-023) as a step; `-REGRESSION-2` covers the record views
(-007..-013); `-REGRESSION-3` covers the grid rows (-014..-020).

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/validation-utils.ts` → `SelectOptionSchema` (`{ value, label?, color? }`, `color` on `^#[0-9a-fA-F]{6}$`) — shared by `createOptionsSchema` and `createStatusOptionsSchema`, so all three selection types agree. **No DDL depends on it** (CHECK constraints build through `optionValue`, which reads only `.value`).
- **Dispatch**: the cell renderers of `src/presentation/islands/data-table/cell-renderers.tsx` receive the field's options and match the stored value against them. The options reach the island through `type-specific-props-builder.ts`.
- **One chip renderer for the family**: `single-select` dispatches to the same chip renderer as `status` (`StatusPillCell`), and `multi-select` to `ArrayChipsCell`.
- **Derive-and-pair is platform behaviour, not per-app CSS** (A7 consequence 2): it is the platform's half of the pair and cannot live in config. `deriveOptionChipColors` (`src/domain/kernel/color/option-chip-color.ts`) returns `{ fill, foreground, border }` and carries the proof of its AA floor: black-vs-white is the only foreground choice with a provable bound (the two contrast curves cross at ~4.58:1, so taking the larger never drops below AA for any sRGB fill). It is the one contrast derivation. `computeStatusPillClasses` (`src/presentation/design/cell-affordances-default-classes.ts`) is a five-tone class lookup that takes no hex and computes no ratio: it supplies the neutral fallback chrome for options declaring no colour.

#### Option labels (-021..-023)

- **Labels are resolved on the server**: the island has no translation catalogue, so `withResolvedOptionLabels` (`src/presentation/render/props/option-labels.ts`) resolves each option's label in the page language — `$t:` keys included — where the grid's props are built, through the same `readColumnOptions` reader the record drawer and a `formRef` form use. The island receives display-ready `{ value, label, color }` options and never sees a `$t:` key; `StatusPillCell` and `ArrayChipsCell` (`src/presentation/islands/data-table/cell-renderers.tsx`) draw the label and keep matching the paint on the stored value.
- **The stored value stays the record's**: sorting, filtering, inline editing and the records API keep reading the value; only the drawn text changes.

#### Record views (-007..-013)

- **The declared colours reach the islands as a `value → hex` map.** `resolveChipPaint` (`src/presentation/islands/data-table/cell-renderers.tsx`) is the pattern: match the value against the field's options, read the declared `color`, derive, and return `undefined` when the option declared none so the caller keeps its existing chrome.
- **The kanban headers use the same map.** `resolveKanbanColumnColors` (`src/presentation/render/props/type-specific-props-builder.ts`) builds it from a coloured groupBy field; `colorField` names its own field.
- **Which spelling plumbs through.** `type-specific-props-builder.ts` forwards `component.colorField` for kanban and calendar (top level) and `componentProps?.colorField` for a record-bound `timeline` (inside `props`). Kanban's card fill is resolved from `card.colorField` by `resolveDataColor`.
- **These criteria assert the resolved pixel.** `APP-PAGES-KANBAN-015`, `APP-PAGES-TIMELINE-005` and `APP-PAGES-CALENDAR-008` assert the mechanism (an attribute, a visible event), not the paint.

#### Grid rows (-014..-020)

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` → `DataTableSchema.rowColorField` (optional string), plus the matching entry in `dataTableFields` (`.../data/data-table/index.ts`). Declaring it on only one of the two would type a key that `validate` then rejects as an excess property; the `DataTableSchema <-> dataTableFields` unit test guards that pair.
- **One resolver.** `resolveFieldOptionColors` + `resolveRecordColor` (`src/domain/kernel/color/record-color.ts`) answer "what does this value paint", and `deriveOptionChipColors` owns the AA foreground. The grid passes an **empty** fallback palette, as kanban does.
- **The chrome rule lives in one expression.** Striping, hover and selection are composed into a single `className` template on `<tr>` (`src/presentation/islands/data-table/data-row.tsx`), and `DataRowContext` is assembled once per body render in `body.tsx` and shared by the flat and grouped paths, so neither path can drift. Its output for an unfilled row is what -020 measures.
- **`aria-selected` is independent of the fill** (`data-row.tsx` sets it from `row.getIsSelected()`), hence -017 asserts a painted mark, not the attribute.

#### Cells without a surface of their own (-032, -033)

- **An outlined chip is not a chip surface.** `resolveOptionChipPaint` (`src/presentation/design/option-chip-paint.ts`) paints `outline-dot`, `outline` and an uncoloured option as a transparent chip, so the label sits on the row's fill and takes its ink. Only the `filled` form has a surface of its own, which is the case -029 guards. The leading dot of an `outline-dot` chip in the `rowColorField` column is the fill's own colour and so does not show; the label carries the value, so the dot is not asserted.
- **A column `format` takes the row's ink too.** `formatClassOf` (`src/presentation/islands/data-table/cells/format-classes.ts`) wraps every mono and date readout in `computeCurrencyDisplayClasses()` (`src/presentation/design/field-affordances-default-classes.ts`); on a filled row the readout reads in the row's derived foreground, as a `currency` field drawn without a column format does.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS: Field-type cell renderers

**As a** developer,
**I want to** have every field type render a purpose-built grid cell,
**so that** a rating reads as a score, a duration as a duration and an attachment as a file — without me having to opt into a column `format` for each one, or read `[object Object]` where a photo should be.

### Overview

Every field type draws a cell of its own rather than its `String(value)`.

Two of those are worth naming because they are not what a reader would predict. **`duration` is stored differently per dialect** — Postgres hands back the `INTERVAL` string (`01:00:00`), SQLite the `INTEGER` seconds (`3600`) — and the cell reads the same from both. And **the attachment cells are already enriched**: the records API replaces the storage key with a `{ key, signedUrl }` object, so the URL those cells need is already in hand.

`checkbox` draws its boolean mark from the field type alone; the opt-in `format: check-cross` on a column is a separate choice.

### Which of these may carry colour

[ADR-024 A7](../../../../architecture/decisions/024-restraint-as-the-design-default.md) admits colour where it renders **data** and refuses it where it renders **the platform**; the operational test is _who chose the vocabulary_. Three of the eight sit on that line and they do not all fall the same way:

- **`color` — data, always.** The stored value _is_ a colour the author's record declares. Refusing to paint it would make the field type meaningless.
- **`progress` — data when `color` is declared, chrome when it is not.** `ProgressFieldSchema` carries an optional `color` on the same `^#[0-9a-fA-F]{6}$` grammar options use. A declared hue is the author's; an undeclared one would be Sovrium deciding what colour "progress" is. A7 ruling 5 applies unchanged — an opt-in, not a repaint.
- **`rating` — chrome, always.** `RatingFieldSchema` has `max` and `style` and **no `color`**. `style: 'stars'` selects a glyph, not a hue, so the author has declared nothing about colour and gold stars would be the platform inventing a vocabulary and attributing it to them — the trap A7 ruling 1 names when it holds the Admin Space's own status pills to be chrome _because_ they look like status chips. Adding a `rating.color` would be new schema surface and is out of scope.

Monochrome is asserted as **chroma measured from the resolved pixel**, not as a class or token name.

### Configuration

```yaml
fields:
  - { name: quality_rating, type: rating, max: 5, style: stars }
  - { name: stock_level, type: progress, color: '#16A34A' } # declared → painted
  - { name: completion, type: progress } # undeclared → neutral
  - { name: swatch, type: color }
  - { name: barcode, type: barcode, format: EAN-13 }
  - { name: lead_time, type: duration, displayFormat: 'h:mm' }
  - { name: discontinued, type: checkbox }
  - { name: photo, type: single-attachment }
  - { name: gallery, type: multiple-attachments }
columns:
  # no `format` — the field type alone must produce the right cell
  - { field: discontinued, label: Discontinued }
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                               | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-CELLRENDER-001          | A rating cell renders one glyph per declared `max`, filled to the stored value, with a text equivalent                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-002          | Filled and unfilled rating glyphs read differently, so the score is legible without counting                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-003          | A progress cell renders a bar whose fill width tracks the value, with an accessible readout                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-004          | A progress bar paints a declared `color`, and stays neutral when none is declared                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-005          | A color cell paints the stored hex as a bordered swatch and keeps the code readable                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-006          | A barcode cell renders every digit of its code, readable and unclipped, and exposes its symbology                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-007          | A duration cell honours its `displayFormat`, reading the stored value as seconds                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-008          | A checkbox cell renders a boolean affordance from its field type alone                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-009          | A single-attachment cell links the file by name rather than printing its object                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-010          | A multiple-attachments cell lists one named link per file                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-011          | A to-one relationship cell shows the related record via its declared `displayField`, not the FK                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-012          | A to-many relationship cell renders one labelled pill per linked record, and none when unlinked                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-013          | A relationship declaring no `displayField` keeps showing the identifier rather than guessing a label                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-014          | A datetime / created-at cell renders a human-readable instant, not a raw ISO string                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-015          | A rich-text cell previews the prose with markup stripped, never escaped, never executed                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-016          | A grid column naming a `displayField` shows the related label even when the table declares none                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-017          | Filtering a labelled column and picking a new value in it both still work on the stored key                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-018          | A column `displayField` the reader may not read keeps showing the key                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-019          | Validation refuses a column `displayField` on a non-relationship field or naming a missing field                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-REGRESSION   | Every registry-less field type renders a purpose-built cell, colour admitted only where declared                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-020          | A `user` cell shows the account name and its initials, not the user id                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-4 | A reader scans a task grid by owner name                                                                                                                                                                | [ ]    |
| APP-PAGES-DATATABLE-CELLRENDER-021          | An attachment cell names the file as it was uploaded, as a link to it, never by the storage key that keeps it unique                                                                                    | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-5 | An operator reads the activity log with each receipt by its name                                                                                                                                        | [ ]    |
| APP-PAGES-DATATABLE-CELLRENDER-022          | A single-line-text cell reads the stored text                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-023          | A long-text cell shows as many lines as its row holds (one at the grid's short row, two at a tall row), never growing the row, and carries the whole text in its `title`                                | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-024          | A signature cell reads `Signed by <signer>`, never the stored object                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-025          | An AI summary, generated or translated text cell shows the text clamped like a long text, followed by one `AI` mark; a cell no AI field wrote carries none                                              | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-026          | An AI category cell draws the category as the pill a single-select value takes, with one `AI` mark                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-027          | An AI tag cell draws one chip per tag, with one `AI` mark                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-028          | An AI sentiment cell draws the sentiment's label as a pill, with one `AI` mark, never the stored object                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-029          | An AI extraction cell draws the JSON preview a `json` field takes, with one `AI` mark                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-030          | A declared column naming no `format` draws the same typed cell as the column the grid derives for that field                                                                                            | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-031          | A one-to-many relationship cell names every record pointing back at the row (one labelled chip each, through the field's `displayField`) and draws none when nothing points back                        | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-032          | A to-many relationship cell holding more records than its column fits keeps one line: the chips that fit, then a « +N » chip counting the rest and naming them, and its row keeps the grid's row height | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-033          | A multi-select or array cell keeps its chips on one line: the ones that fit, then a « +N » chip counting the rest and naming them, and its row keeps the grid's row height                              | ✅     |
| APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-6 | A joiner reads a quotes grid where every text, signature and AI value reads as what it is                                                                                                               | ✅     |

### A `user` cell names the person (-020)

The cell reads the one label resolution every read surface shares (DEC-175): the account's display name, its email when the account has no name, and the stored id nowhere in the text. The id stays the value the filter, the sort and the editor work on — the same split a relationship `displayField` label makes.

### Ruling: `displayField` is a display contract, not an editor-only hint

A `relationship` cell shows the related record through the declared `displayField`, and the inline
picker reads the same key. A config author has every reason to conclude it applies everywhere, and
it does.

Hence `-013`: absent a declared `displayField`, the cell keeps showing the
identifier. Resolving a label nobody asked for would mean picking a column by
convention, and the point of `-011` is that the resolution is gated on the
_declaration_, not on the field type.

`datetime` and `created-at` read as a human-readable instant, resolved in the same
`fieldMeta.edit.timeZone` the editor uses, so the editor and the cell agree on the instant they are
showing.

`rich-text` shows a plain-text preview with markup stripped. Ruling 4 under `US-…-CELL-EDITORS`
keeps the rich-text _editor_ out of the grid cell because a row is a dense single-line surface, and
the display side follows the same reasoning. That also keeps the cell off `dangerouslySetInnerHTML`:
a stored body is author content, and a grid cell draws no HTML from it.

### A page may name the label column itself

An undeclared label is never guessed (`-013`). The usual lever is to declare `displayField` on the
table field, and every read surface follows it. But the person reading a grid is not always the
person who wrote the table, so a grid column may also name one:

```yaml
columns:
  - { field: channel, label: Channel, displayField: name }
```

The column's `displayField` is a request, not a declaration: the grid forwards
it to the records list as `?labels=channel:name`, and the label comes back
beside the key under `_display` exactly as a declared one does. Three rules
follow from that, and each is a criterion:

- **The key is still the value** (`-017`). Filtering, sorting and the inline
  picker work on what is stored; the picker searches on the named field and
  writes the key.
- **Naming a field does not widen what the reader may see** (`-018`). The label
  is read from the related table, so it obeys that table's field permissions;
  a reader who may not read the field sees the key.
- **A misnamed column is refused at validation** (`-019`), naming the column,
  the field and the related table. The records API itself drops a pair it
  cannot honour and shows the key, because a URL typo should cost the label
  and not the page; config has a validator, so config is told.

A DECLARED label obeys the same permission rule as `-018`
(`APP-TABLES-FIELD-TYPES-RELATIONSHIP-028`, `API-TABLES-RECORDS-LIST-055`).

`ColorSwatchCell` paints a swatch and prints the code beside it, deliberately — the value is the
datum, and painting it must not cost the ability to read or copy it. That is covered by `-005`.

### E2E spec ID → file mapping

| Spec ID range                                                           | Spec file                                                                  |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-CELLRENDER-001 .. -020 + -REGRESSION, -REGRESSION-4 | `specs/pages/data-components/data-table/field-type-cell-renderers.spec.ts` |
| APP-PAGES-DATATABLE-CELLRENDER-022 .. -033 + -REGRESSION-6              | `specs/pages/data-components/data-table/field-type-cell-renderers.spec.ts` |

### Every field type has a cell (-022 … -030)

The text types, a signature and the seven AI types each draw a cell of their own. An AI value draws
the cell of what it OUTPUTS — text, a pill, chips, a label, a JSON preview — followed by the same
visible `AI` mark the record drawer draws (`<span data-ai-value>AI</span>`), so a reader tells what
a model wrote from what a person typed. A record read mints no download URL for a signature's image,
so the cell names the signer rather than drawing the mark.

A column declared by hand with no `format` reads the field-type cell like a derived one (`-030`); an
explicit `format` still wins.

`APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-6` walks `-022` … `-030`.

`APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-2` is the split regression sibling
covering `-011` … `-015`. It boots a second fixture (relationships need related
tables) and is deliberately not folded into the first regression.
`APP-PAGES-DATATABLE-CELLRENDER-REGRESSION-3` covers `-016` … `-019` over a third
fixture, for the same reason.

### Implementation References

- **Display metadata**: `rating.max`, `rating.style`, `progress.color`, `barcode.format`, `duration.displayFormat` and `currency` reach the browser through the cell meta (`FieldMeta` in `src/presentation/islands/hooks/use-inline-editing.ts`), shared with `US-PAGES-DATA-COMPONENTS-DATA-TABLE-DISPLAY-CONFIG`.
- **Registry**: `src/presentation/islands/data-table/cell-renderer-registry.ts`; renderers in `cell-renderers.tsx`, with their default classes in `src/presentation/design/cell-affordances-default-classes.ts` so a tenant `app.design.*` override still wins.
- **`duration` is stored in seconds.** The schema (`default` → "in seconds"), the SQL mapping (`INTERVAL` → SQLite `INTEGER`, "a count of seconds") and the manual all say **seconds**, and the numeric and string branches of the formatter agree.
- **`checkbox` has no link to `check-cross`.** The column format is a page-component concern and the field type a table concern; nothing maps one to the other. An explicit `format` wins — the precedence chain in `formatting.tsx` puts `valueLabels` → `format` → field-type renderer → `String(value)` in that order.
- **Relationship display is a read-side join.** The list read resolves the declared column server-side and sends the label beside the key.
- **`datetime` / `created-at`** use the grid's `formatDate` (`formatting.tsx`). `isDateRelatedType` in `display-formatter.ts` is `date | datetime | time` — it excludes `created-at`.
- **Sanitisation stays canonical.** A stripped-text preview may reuse `sanitizeRichTextHTML` (`src/domain/kernel/sanitize/html-sanitization.ts`) plus a text extraction; there is no second sanitizer.
- **Attachments: no thumbnail pipeline exists.** Neither media schema declares a thumbnail option, so these cells render no `<img>` — a filename link to the already-signed URL. The enriched value shape is `{ key } & ({ signedUrl, signedUrlExpiresAt } | { url })` from `attachment-url-enricher.ts`; the display name is the key's basename unless `storeMetadata` supplied a `filename`.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-PAGE-SIZE: Page size window

**As a** developer,
**I want to** be told at validation when a grid page size is above what the records API serves, and have every grid offer the same page sizes,
**so that** a reader never picks a page size that makes the grid fail, and finds the sizes she expects on every grid.

### Overview

The records API serves at most 100 rows per request and answers a larger `limit` with a 400 rather
than clamping it (`API-TABLES-RECORDS-LIST-050`) — an API caller walking `offset += limit` must
never be served a narrower page than the arithmetic it is doing. A grid page size, though, is config
the API never sees until a reader picks it.

The ceiling therefore belongs at validation, where the author reads it:
`pagination.pageSize` and `dataSource.pagination.pageSize` are refused above
100, and the message names the offending value and the ceiling ("use 100 or
fewer"). `-004` is the control — 100 itself is accepted and served in full —
so "refuse every page size" cannot pass the other two.

The sizes a reader may pick are the engine's (DEC-1624): every numbered grid
offers its own `pageSize`, 25, 50 and 100, each once and in increasing order,
so the list can never cross the ceiling (`-001`). The `pageSizeOptions` key
that listed them per grid is refused, naming that offer (`-018`). The reader's
pick is kept for a signed-in reader across visits (the per-reader view state
of DEC-1623); a visitor without an account keeps it for the visit.

The window has a second bound, `dataSource.limit`, and it belongs to the
author rather than to the API: a dashboard's "latest drafts" grid declares
`limit: 5` and means five. The grid asks the records API for no more than the
limit, shows no more, and draws no pager when the limit fits on one page —
a pager would count every matching row and lead the reader past the cap. With
a `pageSize` smaller than the limit, the page size sets each page and the limit
sets the total, the same `min(limit, pageSize)` a row-bound container already
applies. A `limit` above 100 is the reader's total, not a request size, so it
needs no ceiling of its own: each page still stays within the window.

Reading every row of a large table on one screen is
`US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOAD-MORE`, not a larger page.

### Configuration

```yaml
type: table
dataSource:
  table: candidatures
pagination:
  pageSize: 100 # 100 is the ceiling; the reader is offered 25, 50 and 100
```

```yaml
type: table
dataSource:
  table: posts
  filter: [{ field: status, operator: eq, value: draft }]
  sort: [{ field: last_edited, direction: desc }]
  limit: 5 # the five latest drafts — asked for as 5, shown as 5, no pager
columns: [{ field: title }]
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                              | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATATABLE-PAGESIZE-001          | A grid offers its page size, 25, 50 and 100 rows per page, each once and in increasing order, and serves the size the reader picks                                                                     | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-002          | A grid `pageSize` above 100 is refused at validation                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-003          | A `dataSource.pagination.pageSize` above 100 is refused at validation                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-004          | Page sizes up to 100 are accepted, and a 100-row page is served in full (the control)                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-REGRESSION   | An author is told the page-size ceiling at validation, and a grid at the ceiling serves it                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-005          | A grid declaring `dataSource.limit` asks the records API for that many rows and shows no more, keeping its filter and sort                                                                             | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-006          | A `limit` no larger than the page size leaves nothing to page through, so no pager is drawn                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-007          | With a page size smaller than the `limit`, each page is page-size long and the pager counts no more than the `limit`                                                                                   | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-REGRESSION-2 | An editor sees the latest drafts the author capped a dashboard grid at, and a capped grid pages within its cap                                                                                         | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-008          | A grid declaring no `pagination` draws its bottom bar with the range (`1–25 of 30`) and a pager that reaches the rows past the first page                                                              | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-009          | A `dataSource.pagination.pageSize` on a grid with no grid-level `pagination` sets the rows the grid asks for, and a grid of several pages draws its pager                                              | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-010          | With a page size on the grid and another on its binding, the grid's own `pagination.pageSize` decides the page                                                                                         | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-011          | A grid whose rows fit on one page draws no page navigation and counts its rows on one line (`3 rows`)                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-012          | A one-row grid that names no noun for its rows carries no count line                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-013          | A grid naming its rows with `countLabel` counts them in that noun, in the singular at one row                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-014          | A toolbar View menu is drawn only on a grid with more than one page                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-015          | A grid of several pages narrowed by a search keeps its View menu                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-016          | A grid with row selection whose checked rows no verb can act on (no bulk action, no Delete, no Export selected, no published selection) draws no checkboxes, unless it declares `showCheckboxes: true` | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-017          | A grid whose rows fit on one page exposes no `pagination` landmark, its count line is not navigation; once it spans pages, the same bar is the `pagination` landmark                                   | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-018          | A grid declaring `pageSizeOptions` is refused at validation, naming the sizes every grid now offers                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-PAGESIZE-019          | On a phone the pager keeps one line and draws no page-size choice, and the grid serves its own page size                                                                                               | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                         | Spec file                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------- |
| APP-PAGES-DATATABLE-PAGESIZE-001 .. -019 + -REGRESSION, -REGRESSION-2 | `specs/pages/data-components/data-table/page-size-window.spec.ts` |

### Implementation References

- **The ceiling lives in the kernel**: `MAX_PAGE_SIZE` is in `page-window.ts`, in the kernel's `sql` topic (`src/domain/kernel/sql/`); `src/domain/models/api/common.ts` re-exports it and the island's request hook imports it.
- **Checks**: `Schema.isLessThanOrEqualTo(MAX_PAGE_SIZE)` on `pageSize` in `src/domain/models/app/pages/components/pagination.ts` and in `data-source.ts` — each after its `description`, never before it.
- **Message**: it names the offending value and the ceiling — "pageSize 150 is above the 100 rows per page the records API serves; use 100 or fewer".
- **The offered sizes** (`-001`): `src/presentation/islands/data-table/pagination/pagination-controls.tsx` draws `[pageSize, 25, 50, 100]`, de-duplicated and sorted.
- **`dataSource.limit` on a grid** (`-005..-007`): the limit reaches the island with its props, and `src/presentation/islands/data-table/island/setup/row-cap.ts` applies it — `cappedPageSize` requests `min(limit, pageSize)` rows per page (the limit alone when no `pagination` is declared), `cappedTotal` caps the total the pager counts, `cappedRows` trims the last page, and no pager is drawn when the limit is no larger than the page size. The server-drawn row container applies the same rule in `src/presentation/render/resolve/data-source-modes.ts`.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOAD-MORE: Load more

**As a** developer,
**I want to** let a grid append the next page under the rows already shown,
**so that** a reader can scroll a long list in one view without the page asking the server for more rows than it serves at once.

### Overview

A reader of a list of a thousand rows wants one list to scroll rather than a dozen pages to click
through. A single request cannot answer that: the records API serves at most 100 rows at a time, and
a grid that lifted that ceiling for itself would load the whole table on every visit. Appending a
page at a time gives it, one bounded request after another, with every row reachable.

There is no show-all option, for exactly that reason: one unbounded request breaks the ceiling that
protects every other reader of the server.

The grid reads its OWN component-level `pagination` block, so the style is declared there. The "Load
more" control is the one a cursor-paginated system feed draws.

### Configuration

```yaml
type: table
dataSource:
  table: candidatures
pagination:
  pageSize: 100
  style: loadMore # numbered (default) draws page controls
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                           | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-LOADMORE-001                 | The load-more button appends the next page under the rows already shown                                                                                             | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-002                 | Changing the sort or the filter starts again from the first page                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-003                 | A load-more grid draws no page-size selector and no page controls                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-004                 | The load-more button disappears once every row is on screen — it is removed, not disabled                                                                           | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-005                 | Every one of 1,250 rows is reachable by loading again, and no request asks for more than 100                                                                        | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-REGRESSION          | An organiser scrolls the whole contest list in one view, re-sorts it, and reaches the last row                                                                      | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-006                 | `style: infinite` loads the next page when the reader scrolls to the end of the rows, until every row is on screen, with no page controls and no page-size selector | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-007                 | While a page loads the table body is busy, and a polite live region announces how many rows are loaded                                                              | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-008                 | A keyboard reader reaches a Load more control at the end of the rows that loads the next page                                                                       | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-009                 | Changing the sort of an infinite grid reloads it from the first page                                                                                                | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-010                 | A row added while pages are loaded is left out of the continuation, no loaded row repeats, and the count announced includes it                                      | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-011                 | Changing the filter or the search of an infinite grid reloads it from the first page                                                                                | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-012                 | The footer summary of an infinite grid describes every row of the view, loaded or not                                                                               | ✅     |
| APP-PAGES-DATATABLE-LOADMORE-INFINITE-REGRESSION | An organiser scrolls the contest list to its end, by mouse and by keyboard, and re-sorts it                                                                         | [ ]    |

### E2E spec ID → file mapping

| Spec ID range                                                   | Spec file                                                  |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| APP-PAGES-DATATABLE-LOADMORE-001 .. -005 + -REGRESSION          | `specs/pages/data-components/data-table/load-more.spec.ts` |
| APP-PAGES-DATATABLE-LOADMORE-006 .. -012 + -INFINITE-REGRESSION | `specs/pages/data-components/data-table/load-more.spec.ts` |

### Infinite scroll (`-006` … `-012`)

Reference: shadcn/ui Data Table

`loadMore` asks the reader to press a button for each page. `infinite` loads the next page as the reader scrolls to a sentinel at the end of the rows, through the same offset continuation `loadMore` uses — so the ceiling of 100 rows per request holds, and no windowing is involved. The reader is told: the body is `aria-busy` while a page loads, and one polite live region announces "N of M loaded". A reader without a pointer is not left out: a focusable "Load more" control stands at the end of the rows (`-008`). As with `loadMore`, changing the sort starts again from the first page (`-009`), and so does changing the filter or the search (`-011`).

Three rules keep a list that grows while it is read honest. A row added while pages are loaded does not shift the next page: the continuation carries on from the last row loaded, so no loaded row comes back a second time and the new row is not slipped into the middle of the window, while the count announced is out of the new total (`-010`). The footer `summary` is the server's aggregate over the whole view, so it neither grows as pages load nor describes only what is on screen (`-012`). A grid's page size is the author's: an infinite grid draws no page-size selector (`-006`), so a reader never changes it; if a view or a reload changes it, the grid starts again from the first page like any other change to what decides the rows listed. Grouping, selection and row expand act on the rows loaded only — the lane's further criteria for those parts pin it.

The next page is asked for only once the reader has scrolled since the grid mounted: a first page that already fits on screen stays as it is, and its "Load more" control reaches the rest.

```yaml
type: table
dataSource:
  table: candidatures
pagination:
  pageSize: 25
  style: infinite
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/pagination.ts` → `DataTablePaginationSchema.style` (`numbered` | `loadMore` | `infinite`, the same three literals as the shared `PaginationStyleSchema`). No show-all value.
- **Infinite scroll**: the end marker, the keyboard fallback and the polite count are `InfiniteLoadMore` (`src/presentation/islands/parts/infinite-load-more.tsx`), shared with the gallery, the list and the board; the marker is watched by `src/presentation/islands/hooks/use-infinite-sentinel.ts`, which asks for nothing before the reader has scrolled.
- **Query**: `src/presentation/islands/data-table/island/setup/use-records-query.ts` pages with `limit`/`offset`; under `loadMore` it keeps every loaded page keyed by the sort, filter and search in force, so a change to any of them starts again at the first page. The grid's page count collapses to one page of everything loaded (`island/use-table.ts`).
- **Control**: one "Load more" control shared by the grid, the gallery and the list — `LoadMoreButton` in `src/presentation/islands/parts/load-more-button.tsx`. It is removed at the end of the set rather than disabled, as the cursor-feed control is, and it is disabled only while the page it asked for is in flight.
- **Footer aggregates** describe the whole view, not the loaded rows.

### Known limitations

Each is a place where a load-more grid is honest about less than a reader may assume.

- **A filter row the records API cannot express moves the whole panel into the browser.** The
  filter panel travels with the request so that a match on a page not fetched yet is still found.
  `between`, `doesNotContain` and `isNoneOf` have no server spelling, and one of them in the panel
  sends none of the rows to the server rather than half of an `or` — so the panel then narrows only
  the rows already loaded. A match on a later page appears once that page is loaded, and the
  footer aggregates, which are computed by the server, no longer reflect the panel.
- **`equals` / `notEquals` compare case-sensitively on the server and case-insensitively in the
  browser.** A load-more grid filters on the server; a numbered grid filters its page in the
  browser. The two can therefore list different rows for the same `equals` filter on text whose
  case differs. (`contains`, `startsWith` and `endsWith` fold case on both sides and agree.)
- **Loaded pages are not refreshed.** The pages already shown are held by the grid, outside the
  query cache, so a change elsewhere does not rewrite them: an edit made elsewhere
  appears after a sort, filter or search change, or a reload, starts the list again.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-EDITORS: Field-type cell editors

**As a** developer,
**I want to** have every editable field type open a control that can express its value,
**so that** a multi-select is picked rather than typed, a checkbox is toggled rather than spelled `true`, and a datetime is not silently accepted as free text.

### Overview

The grid picks its editor from the field type, through the total `satisfies Record<FieldType, FieldTypeBehavior>` table of `src/presentation/design/field-type-behavior.ts` that both CRUD-form views (SSR skeleton and hydrated island) dispatch through. Adding a field type to the domain's `FieldUnionSchema` breaks that file at compile time, so no type falls through to a bare text box.

```ts
SELECT_FIELD_TYPES = new Set(['single-select', 'status'])
NUMBER_FIELD_TYPES = new Set(['integer', 'decimal', 'currency', 'percentage'])
resolveInputType: 'date' → date; numbers → number; everything else → text
```

### Ruling 1 — `relationship` picker: search, scope, and what `limitToView` does

The picker searches **`displayField` only**, case-insensitively, server-side, capped at **20 rows**, ordered by the related table's primary key.

`displayField` is the only property that names a human-readable column on the related table, so a picker without it can only offer primary keys. When `displayField` is absent the picker offers `id` values and says so; it does not guess a column.

Searching "all readable text fields" is refused. It would make the query shape depend on the related table's width, cross field-level read permissions (a search that matches on a field the caller cannot read leaks its contents through the result set), and give the same keystroke different results for two callers. One declared column is predictable and auditable.

**`limitToView` does NOT participate** in the picker: honouring it means resolving a named view, its filters and its sort at query time, a larger feature with its own permission surface.

10k candidate rows are handled by never fetching them: the cap is applied in SQL, the input debounces, and an empty search term returns the first 20 rather than everything.

**Many-to-many is out of scope.** `relationType: 'many-to-many'` creates no column on either table — it creates a junction table — so there is nothing for the records API to `PATCH`. The inline picker serves `many-to-one` and `one-to-many`, which own a foreign-key column. `allowMultiple` on a FK-backed relationship writes an array to that column and is covered.

### Ruling 2: `user` picker, candidate source and exposure

`UserFieldSchema` declares exactly `type` and `allowMultiple`. There is **no schema-level candidate configuration**: the DDL emits a foreign key to the Better Auth user table (`auth.user` on Postgres, `auth_user` on SQLite) and that is the entire contract.

The candidates come from an authenticated endpoint, `GET /api/users/directory`:

- It answers **`{ id, name, image }` — never `email`**, capped and searchable on `name`. Email is the directory's identifying PII and a `user` field needs a label, not an address.
- **Any authenticated caller** may list candidates, because a `user` field is unusable otherwise.
- The admin directory stays admin-gated and is not reused.
- `image` is there because `name` is user-supplied and non-unique, so two accounts called "Jean
  Martin" are indistinguishable from a label alone. It is nullable: two identical names with no
  avatars are merely ambiguous.
- Agent accounts are excluded. They are mirrored into the auth user table so they inherit RBAC; the
  account-address suffix is the predicate that separates a person from automation, and it is the
  only one portable across both dialects.

Its own acceptance criteria live with the field that needs it — see
`APP-TABLES-FIELD-TYPES-USER-006` .. `-009` in
[the `user` field story](../../tables/field-types/advanced/user.md).

### Ruling 3 — attachments: the cell opens the existing upload, and one column type is a trap

The cell does **not** host a bare file input. Opening the editor mounts the same two-phase upload the CRUD form already uses — `POST /api/buckets/:bucket/files` (multipart) → store the returned key — in a popover anchored to the cell. Reusing it is what keeps MIME/size validation, the `bucket` binding and the DEC-071 `default` fallback in one place; a second uploader would fork all three.

No thumbnail pipeline is specified: neither media schema declares one. The editor shows a filename, as the read-only renderer does.

**One column type is a trap:** `single-attachment` maps to `VARCHAR(255)` **unless** `storeMetadata: true`, which promotes it to `JSONB`. The editor writes the bare storage key when `storeMetadata` is absent and the metadata object only when it is set. Both variants are specified.

### Ruling 4 — `rich-text`: a popover editor, not a grid cell and not the drawer

The cell opens the **existing** `rich-text-editor-field` island in a popover, honouring the field's declared `toolbar`, `placeholder` and `maxLength`, as the CRUD form does. It is not inlined into the `<td>`: a Tiptap surface in a table cell fights the row's height and its own toolbar.

It does **not** route to the record drawer.

Ecoconception **R2** is satisfied by construction: the island is `React.lazy`-loaded, so a grid with no rich-text column ships none of Tiptap.

`maxLength` emits a DDL `CHECK (LENGTH(col) <= n)` measured on the **stored HTML**, while visible text is shorter: six characters of bold text are 6 to a visible-text counter and 23 to the constraint. The editor therefore budgets against the serialized HTML, so a value the counter calls legal is never rejected by the database.

### Ruling 5 — `checkbox` and `rating` commit on a single click, and R1 must widen first

Both are single-gesture edits. Requiring double-click-to-open before a single click to toggle is two gestures for one bit. They commit on a single click, with no separate editor state.

This is safe because the click stops at the cell on the same condition that makes the row clickable — a row action, or `selectionMode: single` — so ticking a checkbox never selects its row.

`rating` carries a second constraint: `max` emits `CHECK (col >= 1 AND col <= max)` — the implicit minimum is 1, and `RatingFieldSchema` declares no `min`. **Clicking the current value therefore cannot clear to 0**; it clears to `NULL`, which the CHECK permits. Writing 0 is a constraint violation, not a clear.

Colour is unchanged from [ADR-024 A7](../../../../architecture/decisions/024-restraint-as-the-design-default.md): `multi-select` chips carry the author's declared option colours because the vocabulary is the author's; `rating` glyphs stay monochrome because `RatingFieldSchema` has `max` and `style` and no `color`, and `style` selects a glyph (`stars` / `hearts` / `circles`), never a hue.

### Ruling 6 — `datetime`: `timeZone`, and the inert twin

The cell edits with a native `datetime-local` control. It **displays** the instant resolved into the field's declared zone and **stores** an ISO-8601 instant; the column is `TIMESTAMPTZ` on Postgres and ISO text on SQLite.

The zone comes from **`timeZone`** (capital Z), falling back to `'local'` — the same resolution `display-formatter.ts` already performs, so the editor and the read-only cell agree by construction rather than by coincidence.

`DateTimeFieldSchema` declares a **second, lowercase `timezone`** with no reader. The specs configure `timeZone`, and one criterion pins that the lowercase twin does nothing.

### Configuration

```yaml
fields:
  - { name: tags, type: multi-select, options: [urgent, backend, frontend] }
  - {
      name: supplier,
      type: relationship,
      relatedTable: suppliers,
      relationType: many-to-one,
      displayField: company,
    }
  - { name: owner, type: user }
  - { name: datasheet, type: single-attachment, storeMetadata: true } # JSONB — metadata object
  - { name: logo, type: single-attachment } # VARCHAR(255) — bare key only
  - { name: discontinued, type: checkbox }
  - { name: quality, type: rating, max: 5, style: stars }
  - { name: inspected_at, type: datetime, timeZone: UTC } # capital Z — the lowercase twin is inert
  - { name: notes, type: rich-text, toolbar: [bold, italic], maxLength: 500 }
columns:
  - { field: tags, label: Tags, editable: true }
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                           | Status |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-CELLEDITOR-001             | A multi-select cell picks from its declared options and stores an array, not a joined string                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-002             | A relationship cell searches the related table on `displayField` and stores the foreign key                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-003             | A user cell picks a directory entry by name and never exposes an email                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-004             | An attachment cell uploads through the bucket and writes the shape its column type accepts                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-005             | A checkbox cell toggles on a single click and stores a boolean, without selecting its row                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-006             | A rating cell sets a score on a single click and clears to null rather than to zero                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-007             | A datetime cell edits in its declared `timeZone` and round-trips an instant, not free text                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-008             | A rich-text cell opens the existing editor with its declared toolbar and budgets against HTML                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-009             | Tab commits and advances out of a select-like editor instead of being swallowed by it                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-010             | Tab commits and advances out of the attachment editor's file control                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-011             | Tab commits and advances out of the rich-text surface rather than indenting inside it                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-012             | Every new editor opens and persists inside a grouped grid, not only a flat one                                                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-013             | Escape dismisses every new editor without writing                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-014             | The grid resolves its editor through the total field-type dispatch, so no type falls through                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-015             | A code cell opens the CodeMirror editor its field `language` declares                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-016             | A code cell accepts multi-line source and stores the newlines                                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-017             | A code cell's editor is drawn from every property its field declares, and an undeclared one keeps the default                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-018             | A grid offers, in the editor of a field a transition rule moves, only the values the record may move to                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-019             | A datetime cell whose column names no zone reads and writes on the operator zone clock, as an edit form does, whatever the browser zone: a typed time is stored as the instant a form would store and shows the same after a reload | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-REGRESSION      | An operator edits every field type inline, on both dialects, flat and grouped                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-CELLEDITOR-CODE-REGRESSION | An operator rewrites a stored query from the grid, over two lines                                                                                                                                                                   | [ ]    |

### E2E spec ID → file mapping

| Spec ID range                                                               | Spec file                                                                |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| APP-PAGES-DATATABLE-CELLEDITOR-001 .. -019 + -REGRESSION + -CODE-REGRESSION | `specs/pages/data-components/data-table/field-type-cell-editors.spec.ts` |

#### `code` gets the same editor in a grid cell and in a form (APP-PAGES-DATATABLE-CELLEDITOR-015 / -016 / -017)

The read path renders `CodeInlineCell`, so the cell shows the source styled as code, and the editor
holds newlines, so correcting a stored query from the table keeps its line breaks.

`code: CodeCellEditorBoundary` is in `WIDGET_EDITORS`
(`src/presentation/islands/data-table/editors/editor-registry.tsx`), wrapping the same lazy
CodeMirror chunk the CRUD form's `code` field uses — so a page carrying a grid and a form downloads
it once. Tab is the commit gesture, because Enter belongs to the surface: the position `-011` takes
for rich text.

All five of the field's editor properties cross into the browser through `EDIT_META_KEYS` and are
spread onto the cell's surface **conditionally**, so an absent one keeps `CodeEditorField`'s own
default rather than overwriting it with `undefined`. That conditional spread is what `-017`'s second
column pins — a field declaring only its `language` comes out of the grid looking exactly like an
undeclared editor.

`readOnly` is deliberately not carried: a cell opens an editor only once the grid
has decided the field is editable, so the answer is already known.

The trailing ADD row is a separate surface, pinned as `APP-PAGES-DATATABLE-ADDROW-008` under
`US-PAGES-DATA-COMPONENTS-DATA-TABLE-ADD-ROW`.

### Implementation References

- **Dispatch**: `fieldWidgetOf` over `src/presentation/design/field-type-behavior.ts`. Adding a widget breaks `WIDGET_SHOWS_DECLARED_DEFAULT` at compile time too, which is the point. `-014` is the guard: it asserts no editable type renders a bare text box.
- **Metadata**: the cell meta is `{ type, options?, required?, display?, edit? }`, and the two halves are allowlists — `DISPLAY_META_KEYS` and `EDIT_META_KEYS`, both in `src/presentation/render/props/resolve-field-cell-meta.ts`. A key absent from both reaches the browser as nothing at all. `EDIT_META_KEYS` carries the relationship set (`relatedTable`, `displayField`, `relationType`, `allowMultiple`, `allowCreate`, `maxLinked`), the attachment set (`bucket`, `storeMetadata`, `allowedFileTypes`, `maxFileSize`, `maxFiles`), the rich-text set (`toolbar`, `placeholder`, `maxLength`), all five `code` editor properties (`language`, `lineNumbers`, `tabSize`, `minLines`, `maxLines` — pinned by `APP-PAGES-DATATABLE-CELLEDITOR-017`), and `timeZone`. They are allowlists because their bytes are serialized into `data-island-props` on every page that draws a grid. `multi-select` needs nothing there: `options` crosses verbatim.
- **Shared parts**: the attachment upload is `islands/parts/crud-form/file-field.tsx`; the rich-text editor `islands/parts/rich-text-editor-field/`; the Base UI combobox `islands/select/searchable-select.tsx`.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-SUMMARY: Footer summary aggregates

**As a** developer,
**I want to** have a declared column summary to describe the whole view,
**so that** the total under my grid is the answer to the question it appears to ask, rather than the answer for whichever page happens to be open.

### Overview

A declared column summary describes the whole view, computed by the server, while the grid pages server-side. It stays the same when the reader turns a page, and it narrows with the filter the rows follow.

A summary over a `format: currency` column renders in that format, free of floating-point tails.

### Configuration

```yaml
pagination: { pageSize: 3 }
summary:
  - { field: reference, function: count, label: Orders }
  - { field: units, function: sum, label: Total units }
  - { field: units, function: avg, label: Average units }
  - { field: units, function: min, label: Smallest order }
  - { field: units, function: max, label: Largest order }
  - { field: price, function: sum, label: Revenue } # column declares format: currency
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                | Status |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-SUMMARY-001          | `count` reports every row in the view, not the rows on the current page                                  | ✅     |
| APP-PAGES-DATATABLE-SUMMARY-002          | `sum` totals every row in the view                                                                       | ✅     |
| APP-PAGES-DATATABLE-SUMMARY-003          | `avg`, `min` and `max` span the view, including rows on later pages                                      | ✅     |
| APP-PAGES-DATATABLE-SUMMARY-004          | Paging through the grid leaves every summary unchanged                                                   | ✅     |
| APP-PAGES-DATATABLE-SUMMARY-005          | A summary over a formatted column renders in that format, free of float artefacts                        | ✅     |
| APP-PAGES-DATATABLE-SUMMARY-006          | A summary over a read endpoint totals the feed that endpoint serves, with the grid's page window removed | ✅     |
| APP-PAGES-DATATABLE-SUMMARY-REGRESSION   | Every function describes the view, stays invariant under paging, and renders in column format            | ✅     |
| APP-PAGES-DATATABLE-SUMMARY-REGRESSION-2 | A summary over a read endpoint totals the feed the endpoint serves                                       | ✅     |

The split regression is a SECOND `@regression` in the same file rather than a
sixth step in the first, because the two halves need two differently-shaped apps:
the table binding declares a table and seeds it, and the endpoint binding
declares none and reads an admin-gated system endpoint. Booting the second over
the first inside one test changes the table set under a live instance, which is
what the migration guard refuses — the regression would then fail for a reason
having nothing to do with summaries. `REGRESSION_MISSING_STEPS` reads a file's
`@regression` tests collectively, so `-006` is covered from there exactly as it
would be from a step next door.

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                                                  |
| ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-SUMMARY-001 .. -006 + both REGRESSIONs | `specs/pages/data-components/data-table/footer-summary-aggregates.spec.ts` |

### Implementation References

- **The footer**: `src/presentation/islands/data-table/body-summary.tsx`.
- **The aggregate**: `?aggregate=field:op,…` is parsed in `src/presentation/api/tables/param-parsers.ts`, reaches `repo.computeAggregations` (`src/application/use-cases/tables/list-records-program.ts`) and runs as SQL over the whole filtered table.
- **Filters narrow the summary too.** The aggregate follows the same filter the rows follow, or the footer would describe a different set than the grid.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-DISPLAY-CONFIG: Declared display config

**As a** developer,
**I want to** have the grid act on the display options I declare and to fit the screen it is drawn on,
**so that** a euro price reads as euros, a numbered row has a number, and a reader on a phone can reach the controls.

### Overview

Three things the display layer reads from the config or the screen:

**A declared currency code** — with its `precision`, `symbolPosition` and `thousandsSeparator` — sets how a `format: currency` column reads.

**`showRowNumbers`** draws a row-number column that keeps counting across pages.

**The controls row above the grid fits a phone** (375px wide) instead of overflowing its container.

### Configuration

```yaml
fields:
  - { name: unit_price, type: currency, currency: EUR, precision: 2, thousandsSeparator: comma }
columns:
  - { field: unit_price, label: Unit price, format: currency }
showRowNumbers: true
pagination: { pageSize: 3 }
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                      | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-DISPLAYCFG-001        | A currency column renders the symbol, precision and grouping its field declares                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-DISPLAYCFG-002        | `showRowNumbers` renders a row-number column that keeps counting across pages                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-DISPLAYCFG-003        | The controls row above the grid fits a 375px viewport instead of overflowing its container                                                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-DISPLAYCFG-004        | A formula column renders the currency it declares; one declaring none keeps USD                                                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-DISPLAYCFG-005        | On a French page, an amount whose field declares `thousandsSeparator` but no `symbolPosition` puts the symbol where French does, its digits grouped by the declared separator (`9 600 €`, `48500 €`, `1.234,50 €`), while an English page still reads `€9 600` | ✅     |
| APP-PAGES-DATATABLE-DISPLAYCFG-006        | A `formula` field declaring `format: currency` reads as an amount in the page language in a grid whose column declares no format, the grid that derives its columns from the table included: `€46 800` in English, `46 800 €` in French                        | ✅     |
| APP-PAGES-DATATABLE-DISPLAYCFG-REGRESSION | The grid honours a declared currency code and row numbering, and the controls row above it fits a phone                                                                                                                                                        | ✅     |

#### AC-004 — a declared code drives the symbol, not the field's type

A currency code declared on any field type drives the symbol, not only on a `currency` field: a `formula` computing `unit_price * quantity` prints `€85.89` beside the `€28.63` it is multiplied from, and so does the summary under it.

Two halves hold it: `FormulaFieldSchema` carries the five display properties `CurrencyFieldSchema` has (shared via `currency-display.ts`, not copied), and the renderer keys on the declared code. AC-004 covers the pair.

Nothing is inferred. A formula is an arbitrary expression that may reference several fields or none, so it does not inherit a currency from the fields it touches — a rule that guessed would silently repoint the symbol the day somebody edits the expression. The spec carries a second formula over the identical expression declaring no currency, which must keep the USD default; without that control, a change that painted every `format: currency` column with a euro sign would satisfy the rest.

#### AC-005 and AC-006 — numbers follow the page language

**AC-005.** The separator says how the digits are grouped, and that is the author's; where the
symbol goes is the reader's language. On a non-English page a field that declares a separator and no
`symbolPosition` gets the language's currency pattern — the symbol and the space beside it — around
digits grouped by the declared separator. A declared `symbolPosition` places the symbol by hand; the
records API has no page language. The spec takes the French gap before `€` from the browser's own
`Intl` rather than hard-coding a no-break space.

**AC-006.** A `formula` field declaring `format: currency` is the author's statement that the number
is an amount, so its cell reads exactly as a `currency` field's cell does, in the page language, in
a grid whose column declares no format too — which includes the operator console's Records grid,
whose columns are derived from the table. The spec covers an authored grid in English and in French
and a French grid bound to the table its URL names (`columnsFrom: table`).

### E2E spec ID → file mapping

| Spec ID range                                                 | Spec file                                                                |
| ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| APP-PAGES-DATATABLE-DISPLAYCFG-001 .. -006 + -REGRESSION{,-2} | `specs/pages/data-components/data-table/declared-display-config.spec.ts` |

### Implementation References

- **Cell meta** is shared with `US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS`: `FieldMeta` in `src/presentation/islands/hooks/use-inline-editing.ts`.
- **`formatCurrency`**: `src/domain/models/app/tables/display-formatter-service.ts` honours `currency`, `precision`, `symbolPosition`, `negativeFormat` and `thousandsSeparator`, with a `CURRENCY_SYMBOLS` map covering USD/EUR/GBP/JPY/CAD/AUD and a fall-back to the raw code.
- **Row numbers are view ordinals, not page ordinals.** Paging is server-side, so the number is `pageIndex * pageSize + rowIndex + 1`. The column sits alongside the selection checkbox that `island/columns.tsx` prepends.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-AI-STATUS: AI refinement status

**As a** developer,
**I want to** see whether an AI-computed cell was actually refined by the provider, is still being refined, or fell back to its deterministic baseline,
**so that** I can trust the value in front of me instead of reading an unrefined fallback as though an AI had produced it.

### Overview

AI-compute fields resolve in two tiers ([DEC-030 Phase 2](../../tables/field-types/ai/ai-compute-refinement.md)): a deterministic baseline is written synchronously, then a worker refines it with the real provider. `refine-field.ts` step 5 is explicit — _"Provider failure → baseline stays, UPSERT `failed` + error."_

So the baseline **survives** a failed refinement, and it is honest, plausible-looking content. A marker on the cell is what distinguishes it from an AI-refined value.

Without the marker, an unrefined tier reads as a refined one: an `ai-extract` baseline holds the source string in every extracted property, an `ai-translate` baseline is the untranslated text, an `ai-sentiment` baseline a plain score.

The LIST endpoint a grid reads carries the `_aiCompute` block, as the single-record endpoint does; the record drawer reads the latter (`US-PAGES-OVERLAYS-010`). No `AppSchema` option is involved.

### The affordance, and why it is chrome

[ADR-024 A7](../../../../architecture/decisions/024-restraint-as-the-design-default.md) ruling 1 decides this. Its operational test is _who chose the vocabulary_: colour is admitted where it renders **data** the app author declared, and refused where it renders **the platform**. `pending` / `refined` / `failed` / `skipped` is a vocabulary **Sovrium invented**, so a refinement indicator is chrome and stays monochrome — A7 names this exact trap when it holds the Admin Space's own status pills to be chrome _because_ they look like status chips. **`error` keeps its privilege** (ruling 2) as the one colour chrome may use, so a genuine failure may carry it.

| status    | affordance                                                       |
| --------- | ---------------------------------------------------------------- |
| `refined` | **none** — the value stands alone                                |
| `skipped` | **none** — the value is the user's own, and is trustworthy       |
| `pending` | monochrome marker, named "refining"                              |
| `failed`  | `error`-toned marker naming the failure, the fallback and reason |

`refined` and `skipped` carrying **nothing** is load-bearing, not an omission: it is what stops the fix decorating every healthy value, and it is asserted as a count of zero rather than assumed. Per [ADR-024 D4](../../../../architecture/decisions/024-restraint-as-the-design-default.md) the failed state says what happened and what to do next rather than merely marking itself — and the next step it names uses capability that already ships (the field is editable; a user edit marks the row `skipped`), so no retry endpoint is implied.

### Wire contract

```jsonc
"_aiCompute": { "summary": { "status": "failed", "error": "provider unavailable" } }
```

`status` is one of **four** values — `pending` | `refined` | `failed` | `skipped`. The projection carries `status` and an optional `error`; it drops `attempt`. A table with no `ai-*` field omits the block entirely.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                           | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-AISTATUS-001        | A value whose refinement failed is distinguishable from a refined one holding identical stored text | ✅     |
| APP-PAGES-DATATABLE-AISTATUS-002        | A value still being refined is distinguishable from both refined and failed                         | ✅     |
| APP-PAGES-DATATABLE-AISTATUS-003        | Refined and user-overridden values carry no persistent chrome; exactly the two unsettled cells mark | ✅     |
| APP-PAGES-DATATABLE-AISTATUS-004        | The failed state says what happened, that the shown value is the fallback, and what to do next      | ✅     |
| APP-PAGES-DATATABLE-AISTATUS-005        | The marker is chrome: pending monochrome, failed allowed the one reserved `error` colour            | ✅     |
| APP-PAGES-DATATABLE-AISTATUS-006        | A table with no AI-compute fields renders no marker and omits `_aiCompute` entirely                 | ✅     |
| APP-PAGES-DATATABLE-AISTATUS-REGRESSION | A reader can tell refined, unrefined and in-flight values apart across one grid                     | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                          | Spec file                                                             |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-AISTATUS-001 .. -006 + -REGRESSION | `specs/pages/data-components/data-table/ai-refinement-status.spec.ts` |

### Implementation References

- **The list projection.** `createListRecordsProgram` (`src/application/use-cases/tables/list-records-program.ts`) projects a page of records through `readAiComputeStatusesForRecords(appId, tableName, recordIds)`, which takes a batch and issues one query.
- **Renderer**: `src/presentation/islands/data-table/cell-renderer-registry.ts`. `fieldMeta.type` carries the raw `ai-*` literal to the browser; the **status** is a per-record value, not a per-field one, so it travels with the row.
- **Marker shape**: inline SVG at 14/16 px, stroke 1.5, carrying an accessible name — never an emoji and never unicode-as-icon (ADR-024 form rules). Default classes belong in `src/presentation/design/cell-affordances-default-classes.ts` so a tenant `app.design.*` override still wins.
- **No status field in `AppSchema`.** The signal is operational state, not configuration; it is modelled in `system.ai_compute_status` and projected by `status-projection.ts`.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUP-SUMMARY: Per-group summary aggregates

**As a** developer,
**I want to** see each group in a grouped grid carry the same aggregates the footer carries,
**so that** grouping answers "how much per stage" rather than only "which rows sit together", without my having to declare the arithmetic twice.

### Overview

Each group of a grouped, summarised grid carries the declared summaries over its whole-view rows, in
the group's own row so they survive collapse, marked `data-group-summary-field="<field>"`.

The `{n}` of a group header and every total beside it describe the group in the VIEW, not the part of it that landed on the open page, so neither moves on a page turn.

The server computes the answer. `computeListRecordsAggregationBlock` (`src/application/use-cases/tables/list-records-program.ts`) branches on `groupBy` and returns `groups: [{ name, count, aggregations }]` computed over the **full** record list (`repo.listRecords`, before `buildRecordPage` slices), and `?groupBy=` is parsed and permission-checked on the records route.

### Ruling: reuse `summary[]`. No new `AppSchema` key.

**A declared `summary` describes whatever the grid presents as a whole; when the grid is grouped, it additionally describes each group.** The per-group row is emergent from the two keys the author already wrote (`groupBy` + `summary`) rather than configured by a third.

Three alternatives were considered:

1. **A separate `groupSummary[]` array — rejected.** It creates a second aggregate vocabulary that can drift from the first. The arithmetic is identical to `summary[]`'s; nothing about a group makes `sum` mean something different. It also lets an author declare a group total on a column with no footer total, which reads as a bug in every direction.
2. **An opt-in flag — rejected because it has no coherent home.** Grouping is also a **runtime** state (saved views carry `groupBy`), so a grid can be grouped by a reader with no static `groupBy` block for a flag to live on. Hoisted to the top level instead, `groupSummary: true` validates and does nothing on any ungrouped grid.
3. **A per-group configuration of its own — rejected.** The summary function is chosen once per field; a grouped view shows a separate summary for each group as well as the total for the field as a whole.

A grid declaring no `summary` draws no totals, grouped or not.

### Two consequences to hold

**The whole-view footer survives grouping.** The contract is that **`aggregate` + `groupBy` returns both** `groups[].aggregations` and the whole-view `aggregations`; without the second, every footer cell of a grouped grid would render `—`.

`APP-PAGES-DATATABLE-GROUPSUMMARY-004` guards it.

**Groups follow the page; numbers follow the view.** A group with no row on the open page renders **no header** — a header reading `lost (1)` with nothing beneath it is a worse answer than its absence, and the grid's rows and its group headers must describe the same set. The groups shown are therefore the page's; the counts and aggregates inside them are the view's.

### Configuration

This is the whole declaration:

```yaml
pagination: { pageSize: 3 }
groupBy:
  field: stage
  direction: asc
summary:
  - { field: reference, function: count, label: Orders }
  - { field: units, function: sum, label: Net units }
  - { field: units, function: max, label: Largest }
  - { field: price, function: sum, label: Revenue } # column declares format: currency
```

Against the eight-row fixture the specs use (`open` = 10, 20, 5, 40 with two of them off page 1):

| scope            | Orders | Net units | Largest |
| ---------------- | ------ | --------- | ------- |
| `open` on page 1 | 2      | 30        | 20      |
| `open` in view   | **4**  | **75**    | **40**  |
| whole view       | **8**  | **227**   | **100** |

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                           | Status |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-GROUPSUMMARY-001        | Each group renders the declared summaries over its whole-view rows, under the column each describes | ✅     |
| APP-PAGES-DATATABLE-GROUPSUMMARY-002        | A declared count summary answers per group and agrees with the group header                         | ✅     |
| APP-PAGES-DATATABLE-GROUPSUMMARY-003        | Paging through the grid leaves each group aggregate unchanged                                       | ✅     |
| APP-PAGES-DATATABLE-GROUPSUMMARY-004        | The whole-view footer survives grouping and stays distinct from the group totals                    | ✅     |
| APP-PAGES-DATATABLE-GROUPSUMMARY-005        | A group with no row on the open page renders no header, and carries its totals where its rows are   | ✅     |
| APP-PAGES-DATATABLE-GROUPSUMMARY-006        | A group aggregate over a formatted column renders in that format, free of float artefacts           | ✅     |
| APP-PAGES-DATATABLE-GROUPSUMMARY-007        | Collapsing a group keeps its totals visible                                                         | ✅     |
| APP-PAGES-DATATABLE-GROUPSUMMARY-REGRESSION | Grouped totals describe the view, survive paging and collapse, and leave the footer intact          | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                                                     |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-GROUPSUMMARY-001 .. -007 + -REGRESSION | `specs/pages/data-components/data-table/per-group-summary-aggregates.spec.ts` |

### Implementation References

- **The server's numbers.** `computeGroupedAggregations` partitions the FULL record list and fills `groups[].aggregations` on every request carrying both `aggregate` and `groupBy`. `listRecordsResponseSchema` (`src/domain/models/api/tables/tables.ts`) declares that block.
- **The client half is a projection, not a second request.** `use-data-table-query.ts` carries `aggregateParam` and `groupByParam` together, and `groups[].aggregations` is threaded down to the group row the way `aggregations` is threaded to `TableSummaryFooter`. The grouping field can come from the static `groupBy.field` **or** from the runtime grouping state (`use-url-synced-active-view.ts`, saved views) — both produce group totals.
- **Totals belong in the group's own `<tr>`, not in a per-group footer row.** A collapsed group must keep its totals (AC-007), which only works if they live in the row that survives collapse; and an extra `<tr>` inside `<tbody data-group>` would be counted as a data row by the runtime-grouping specs (`APP-RUNTIME-VIEWS-033`/`-034`).
- **One formatter, not two.** The column lookup, the currency options, the `count` exemption and the
  pending placeholder live in `src/presentation/islands/data-table/summary-format.ts`, imported by
  BOTH the footer and the group row. They render the same declaration over two scopes, so the only
  thing that legitimately differs between them is which aggregations block they read.
- **Where each total sits.** `buildGroupSummaryLayout`
  (`.../data-table/group-summary.ts`) gives the group-name cell column 0 plus
  every column after it carrying no summary, then places the rest at their own
  column index. A summary falling inside that absorbed span, or naming no visible
  column at all, renders beside the name rather than being dropped — an unaligned
  number marks a misconfiguration, and discarding it silently would hide one.
- **The group summary cell's hook.** The footer marks each placed cell `data-summary-field="<field>"` (`body-summary.tsx`); the group row's equivalent is `data-group-summary-field="<field>"` inside `<tbody data-group="<value>">`. Alignment itself is asserted geometrically (the cell's horizontal centre falls within its column header's extent).
- **The group-name cell keeps its collapse behaviour.** `GroupHeaderRow` deliberately renders no inner `<button>` (the row itself is the toggle).
- **Filters narrow group aggregates too**, exactly as they narrow the footer's — the parameter rides the same request.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-NESTED-GROUP: Nested grouping

**As a** developer,
**I want to** group a grid by up to three fields at once, each level with its own header order and fold state,
**so that** a reader can see totals per region, per stage within a region, and per owner within a stage, instead of choosing one of the three.

### Overview

A grid groups up to three levels deep: one group plus two subgroups, each with its own field and its
own header order.

`groupBy.thenBy` carries up to two more levels, and **every level is honoured**: each one
partitions, orders its own headers, counts across the whole view, summarises and folds independently
of the levels around it.

### Ruling: one optional `thenBy`, not a widened `field` and not a union

Three shapes could express "more than one level". The choice turns on **how each one fails when only
half the system understands it**:

1. **`thenBy?: [level, level]` on the object — chosen.** Purely additive. Every config naming one
   field is unchanged in behaviour and in type, and a consumer that does not know `thenBy` still
   groups correctly at the first level: it loses depth, not grouping.
2. **`field: string | string[]` — rejected.** One `direction` and one `collapsed` would then have to
   serve every level, which cannot express "regions A→Z, stages Z→A", a per-level order
   `APP-PAGES-DATATABLE-NESTEDGROUP-003` pins.
3. **`groupBy: Level | Level[]` — rejected.** It reads well, but a consumer that forgets to
   normalise reads `.field` off an array, gets `undefined`, and grouping silently DISAPPEARS.

A recursive `then` chain was rejected for a fourth reason: `Schema.suspend` recursion inflates the
decoded type's depth.

**Three levels, enforced.** `maxItems(2)` on `thenBy` refuses a fourth level at
decode. A grid nested four deep has more header rows than data rows; the cap says
so to the author rather than leaving them to infer it from the render.

### The five questions this story answers

| Question                                   | Ruling                                                                                                                                                                                                                                                                | Pinned by  |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Per-group summary at depth 2 and 3?        | **Every level.** The recorded ruling is that a `summary` describes the grid and additionally each group; "each group" gains no exception at depth 2. The reason to nest is to compare a parent's total against its children's — innermost-only destroys exactly that. | `-004`     |
| Whole-view counting at every level?        | **Yes.** A level-2 group can span a page boundary as a level-1 group can, so its count is partitioned over the whole view by a composite key.                                                                                                                         | `-002`     |
| Declared-option ordering per level?        | **Yes, independently.** The rule is a property of the FIELD, not of the depth, and `direction` is per level. An inner `desc` must not reverse the outer level, and an outer `asc` must not override the inner.                                                        | `-003`     |
| Nested field that is not a visible column? | **Allowed**, exactly as at level 1 — it must EXIST on the table, and the group header carries its value. Making nested levels stricter than the primary one would be incoherent.                                                                                      | `-005`     |
| Same field named twice?                    | **Refused at validation.** Every record in a group shares the value the group was formed on, so a repeated level puts one sub-group inside every group and partitions nothing. Always an authoring mistake, with no configuration for which it is intended.           | unit tests |
| Is `collapsed` per level?                  | **Yes.** "Fold everything to compare top-level totals" and "show every region but fold the stages inside" are different requests, both useful; one grid-wide flag expresses only one. Folding nests — a folded parent hides its children's headers too.               | `-006`     |

The duplicate-field refusal is a decode-time verdict with **no rendered surface**, so it is pinned
by unit tests (`…/data-table/schema.test.ts`, covering the duplicate, the depth cap, the empty
`thenBy`, and nested-field existence) rather than by an E2E that could only assert a boot failure.

### A nested group is addressed by its path

At depth ≥ 2 two regions can each contain a `Prospect` group, so `tbody[data-group="Prospect"]`
resolves to two different groups, and a total written into "the Prospect group" is ambiguous. Each
group therefore carries `data-group-level` and a `data-group-path` holding the JSON array of
ancestor values (`["EMEA","Prospect"]`). A delimited string was rejected because any delimiter can
appear inside a field value. `data-group` holds the group's own value.

### One-level grids are untouched

`APP-PAGES-DATATABLE-NESTEDGROUP-007` is the control: it addresses groups by `data-group` only, and
a one-level `groupBy` keeps its numbers and its DOM.

### Configuration

```yaml
type: table
dataSource: { table: deals }
groupBy:
  field: region # level 1
  direction: asc # its own header order
  thenBy:
    - field: stage # level 2, within each region
      direction: desc # independent of level 1
    - field: owner # level 3, within each stage
      collapsed: true # its own fold state
summary:
  - { field: reference, function: count, label: Deals }
  - { field: amount, function: sum, label: Value }
```

Against the nine-row fixture the specs use (`pageSize: 3`):

| scope             | page 1 rows | view rows | view amount |
| ----------------- | ----------- | --------- | ----------- |
| `EMEA`            | 2           | **5**     | **210**     |
| `EMEA › Prospect` | 2           | **4**     | **160**     |
| `EMEA › Won`      | **0**       | 1         | 50          |
| `AMER`            | 1           | **3**     | **160**     |
| whole view        | 3           | **9**     | **450**     |

Every group at every level disagrees with its own page-1 slice, so no reduction over the loaded rows
can pass. 160 + 50 = 210 and 210 + 160 + 80 = 450: the reconciliation `-004` asserts.

### Grouping by a relationship reads the related record's label

A relationship stores the related row's key. Grouping by a relationship names each group the way the
relationship's cells are named: by the related record's label, when one is declared.

| Question                             | Ruling                                                                                                                                                                                                                                                                                            | Pinned by |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Where does the label come from?      | From the same place a relationship cell reads it — the label the records list already returns beside the key, resolved under the reader's permissions. It is declared by the relationship field's `displayField`, or by a grid column over that field naming one. Grouping adds no second lookup. | `-008`    |
| No label declared?                   | **The key stays.** A relationship with no `displayField` keeps its key in the header, exactly as its cells and a board's lane titles do — a label nobody declared is never guessed.                                                                                                               | `-009`    |
| Which order?                         | **The label's.** `direction` orders the headers by what the reader sees, so `asc` puts "Acme Robotics" before "Zephyr Logistics" whatever their keys. Records with no related row still form one group, which sorts first ascending, as an empty value always has.                                | `-010`    |
| At a nested level?                   | **Every level.** A relationship named by `thenBy` is labelled exactly as one named by `groupBy.field`.                                                                                                                                                                                            | `-011`    |
| Two related records sharing a label? | **Two groups.** The group is still the related RECORD: its key addresses it, counts it and totals it, and only the header text changes. Two companies both called "Acme Robotics" stay two groups, each with its own count.                                                                       | `-012`    |

**Many-to-many relationships are out of scope here.** Grouping by one is not labelled: the
whole-view partition that counts each group reads the stored columns, where a many-to-many field has
none (its links live in a junction table), while the loaded rows carry the linked keys. Whether it
means one group per linked record, or one per distinct set of links, is not decided by this story.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                        | Status |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-NESTEDGROUP-001               | A two-level `groupBy` renders a subgroup inside each group, addressable by its full path                                         | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-002               | A subgroup header counts every matching record in the VIEW, not only those on the loaded page                                    | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-003               | Each level orders its own headers independently, with no direction leaking between levels                                        | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-004               | A declared summary answers at every level, and each level reconciles with the one above it                                       | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-005               | Three levels render, and a nested level may group by a field that is not a visible column                                        | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-006               | `collapsed` is per level, and collapsing a group folds the subgroups beneath it                                                  | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-007               | A one-level `groupBy` renders one header and one body per group with a row on the page, in the declared order, and no nested one | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-REGRESSION        | A nested grid addresses, counts, orders, summarises and folds every level independently                                          | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-008               | Grouping by a relationship that declares a `displayField` names each group by the related record's label                         | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-009               | Grouping by a relationship with no `displayField` keeps the key in the group header                                              | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-010               | Groups over a labelled relationship are ordered by the label, not by the key                                                     | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-011               | A nested level grouping by a relationship shows the related record's label too                                                   | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-012               | Two related records sharing a label stay two groups, each with its own count                                                     | ✅     |
| APP-PAGES-DATATABLE-NESTEDGROUP-LABELS-REGRESSION | A grid grouped by a relationship names, orders, nests and separates its groups by the related records                            | [ ]    |

### E2E spec ID → file mapping

| Spec ID range                                                    | Spec file                                                        |
| ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| APP-PAGES-DATATABLE-NESTEDGROUP-001 .. -007 + -REGRESSION        | `specs/pages/data-components/data-table/nested-grouping.spec.ts` |
| APP-PAGES-DATATABLE-NESTEDGROUP-008 .. -012 + -LABELS-REGRESSION | `specs/pages/data-components/data-table/nested-grouping.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/tables/views/group-by.ts` → `DataTableGroupBySchema.thenBy`. The level fields are declared once and spread into both the primary level and the `thenBy` element schema, so the two cannot drift into offering different options at different depths.
- **Validation**: `…/data-table/schema.ts`. `validateDataTableColumns` checks `groupBy.thenBy[].field` alongside the primary field; `validateGroupByLevels` refuses a repeated field and runs for system-source bindings too, since it is decidable without a table. The depth cap is `thenBy`'s own `maxItems(2)`.
- **The grid partitions its own rows.** `buildGroupTree` (`…/data-table/group-order.ts`) walks the loaded page's rows into a tree, and `…/data-table/group-body.tsx` renders it. TanStack's grouping row models can only group a DECLARED column, and a grouping level need not be one (`-005`), so the grid does not use them. `orderGroupValues` is a pure function of (values, direction, declaredOptions) and applies per level.
- **The whole-view numbers.** `?groupBy=` takes the levels as one comma-separated list, outermost first. `computeGroupPartitions` (`…/tables/utils/aggregation-helpers.ts`) partitions by EVERY prefix of those levels, so `groups[]` carries an entry per group at every depth, each with a `path` — the values from the outermost level down to its own. `path` is what makes a nested group addressable: `EMEA › Prospect` and `AMER › Prospect` are different sets and a `name`-keyed map would let one overwrite the other's total. The client keys `groupCounts` / `groupAggregations` by that path, and the DOM exposes it as `data-group-path`.
- **`validateGroupByParam`** (`…/api/tables/field-permission-validation.ts`) checks EVERY named level, for existence and for readability. A `member` grouping by a readable field gets 200, and adding an admin-only field as a second level gets the anti-enumeration 404.
- **Relationship labels on group headers.** `buildGroupTree` (`…/data-table/group-order.ts`) keys every group by the stored value; the header label is carried beside that key and read from the record's `_display` entry for the grouped field — the same entry the relationship cell renders, through the one shared reader (`…/data-table/record-display.ts`, `readDisplayLabel`). With an explicit `direction`, `orderGroupValues` sorts a level by what its header reads, the key breaking a tie. The key addresses the group everywhere (`data-group-path`, the whole-view counts and totals, the fold state), which is what keeps two records sharing a label apart (`-012`). No second request is needed: a relationship that declares `displayField` has its label on every list response, and a column naming one already adds it to the `?labels=` the grid sends — so the header never triggers a second read.
- **Runtime grouping stays one level.** `ui.runtimeGroupBy` is a single field name and saved views persist `groupBy: string | null`; `use-island-setup.ts` builds `{ field: ui.runtimeGroupBy }`, a valid one-level config.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND: Row expand

**As a** developer,
**I want to** say that a grid's rows open into their full record,
**so that** the most ordinary thing a grid does takes one line instead of three declarations across two components.

### Overview

Expand is a **property of the grid**: one key, where the hand-wired form takes `onRowClick: { action: 'openSheet', component: <id> }`, a sibling record-bound `sheet` repeating the same
`dataSource.table`, and a matching id keeping the two in step.

A grid declaring `rowExpand` resolves to exactly the wiring an author writes by hand — a
record-bound panel synthesized beside the grid, opened by an `openSheet` row-click — so the
panel it opens IS the panel the hand-wired form opens, and cannot drift from it.

### Ruling: `boolean | object`, by how each shape fails half-understood

The deciding question is what a half-aware consumer does with each shape:

1. **`boolean | object` — chosen.** A consumer reading `.fields` off `true` gets `undefined` and
   falls through to the derived default, which is what `true` asks for anyway. It degrades to
   CORRECT, and TypeScript forces the normalisation at compile time.
2. **Boolean alone — rejected.** It cannot express a narrowed field list or a read-only panel.
3. **Object alone — rejected.** It makes `rowExpand: {}` the spelling of "yes",
   which is worse to write and worse to read than `rowExpand: true`.

`false` is accepted and means the same as omitting the key, so an author can
switch an expand off in place rather than deleting the line.

### What an expand with no field list shows

**Every declared field of the bound table, in declared order** — resolved by the same
`resolveRecordDrawerFields` the standalone drawer uses, which carries each field's `label` and
`description` through.

**Deliberately not the grid's `columns[]`.** The reason to expand a row is to see
what the row cannot show; deriving from the columns would make expand a no-op on
a grid that shows everything, and would silently hide a field nobody asked to
hide. Columns govern the GRID; they neither narrow nor order the expand, and a
`rowExpand.fields` entry may name a field that is not a column.

The derivation needs a declared table (`resolve-record-drawer-fields.ts`). A `system` detail binding
has none, which is why `rowExpand` refuses a system-source grid.

### The three refusals

Each is a refusal rather than a silent precedence: a config that validates should render something
the author meant.

| Config                                          | Verdict                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rowExpand` + `onRowClick`                      | **Refused.** Two answers to one question — a row has one click. Letting either win silently makes half of what the author wrote do nothing.                                                                                                                                                     |
| `rowExpand` on a `system` / `systemSource` grid | **Refused, with the alternative named.** No field schema to derive from, so it would render an empty panel. Use a `drawer` with `dataSource.system` + `onRowClick`. Narrowing with `fields` does not rescue it — `fields` carries names only, and a system entry additionally needs its `type`. |
| `rowExpand.fields` naming an unknown field      | **Refused**, on the same terms as `columns`, `groupBy` and `summary`.                                                                                                                                                                                                                           |

All three are decode-time verdicts with no rendered surface, so they are pinned by unit tests
(`…/data-table/schema.test.ts`, each paired with a control that validates cleanly) rather than by
E2E specs that could only assert a boot failure.

### Composition: the target decides, and it does not change with depth

A row carries several plausible click meanings at once. The rule — **discriminate by TARGET, never
by timing** — resolves them:

| Click lands on          | Meaning               | Mechanism                                     |
| ----------------------- | --------------------- | --------------------------------------------- |
| An editable `<td>`      | Inline edit           | `stopPropagation` in `data-row.tsx`           |
| The selection checkbox  | Select                | The checkbox's own handler                    |
| A group header row      | Collapse/expand group | The header `<td>`'s `onClick` in `body.tsx`   |
| Any other cell of a row | **Expand the record** | The `<tr>` handler — what `rowExpand` reaches |

**Nested grouping composes for free**, because the discriminator is structural: a group header is a
`<tr>` rendered by `GroupHeaderRow`, not by the shared `DataRow`, so it never carries the row action
at any depth. `-003` pins that a group header collapses instead of expanding.

**Keyboard reachability.** A row carrying an action is focusable and answers Enter, guarded by
`e.target !== e.currentTarget` so an Enter inside a cell editor does not also fire the row. `-005`
requires expand to reuse that route and to add **no visible affordance** — an expand button per row
is exactly the clutter the target rule avoids.

### The hand-wired form stays valid

`onRowClick` with `action: openSheet` and a sibling record-bound `sheet` stays valid. `rowExpand` is a shorthand
for that wiring, not a replacement for the component, because the hand-wired form can do four things
the shorthand deliberately cannot:

1. bind a **different table** from the grid's;
2. bind a **`system` detail endpoint**;
3. be **shared by two grids**;
4. carry footer **`actions`** with `$record` interpolation, plus `role: region`
   and per-entry `renderAs`.

That split is also why `rowExpand.fields` is a list of NAMES rather than a second
field-entry vocabulary: reusing `RecordDrawerFieldSchema` would force an author
to restate each field's `type`, and a parallel entry schema could drift from the
one it describes. An author who needs per-entry control uses the drawer.

`APP-PAGES-DATATABLE-ROWEXPAND-006` is the control: it asserts only the hand-wired path and never
mentions `rowExpand`.

### Configuration

```yaml
# The whole declaration.
type: table
dataSource: { table: deals }
rowExpand: true
```

```yaml
# Narrowed, read-only, renamed. `notes` need not be a column.
type: table
dataSource: { table: deals }
columns:
  - { field: name }
  - { field: stage }
rowExpand:
  fields: [notes, name]
  canEdit: false
  title: Deal detail
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                       | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-ROWEXPAND-001          | `rowExpand: true` opens the record with one control per declared field, including fields the grid omits                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-002          | An explicit field list narrows the panel, in its own order, and `canEdit: false` removes the save affordance                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-003          | On a grouped grid a data row expands and a group header collapses its group instead                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-004          | An editable cell and the selection checkbox keep their own clicks, and a plain cell expands                                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-005          | A row is keyboard-reachable and Enter expands it, without adding a visible affordance                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-006          | The hand-wired `onRowClick` plus sibling record-bound `drawer` keeps working unchanged                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-REGRESSION   | A grid expands rows while grouping, editing, selection and the keyboard keep their own gestures                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-007          | An expand with no field list names only the fields its reader may read, and offers a control only for a field she may write. A readable field she may not write shows its value                                                                 | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-REGRESSION-2 | An expand shows a member only what she may read and edits only what she may write                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-008          | An expand derived from the table draws a `json` field read-only as a term/definition list, each key a term over its value, as `renderAs: key-value` does in a record drawer, never as `[object Object]`                                         | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-REGRESSION-3 | A sales rep opens a deal and reads where its lead came from (regression, folded into `APP-PAGES-DATATABLE-ROWEXPAND-REGRESSION`)                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-009          | With `placement: inline`, a row's toggle draws the record as one full-width row directly under it and reads `aria-expanded="true"`; Enter and Space close and reopen it, and no panel opens beside the grid                                     | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-010          | With `placement: inline`, expanding a second row closes the first by default, and `single: false` lets both stay open                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-011          | On a polling grid an expanded inline row stays open across a re-read and shows the fresh values                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-012          | With `placement: inline` and `canEdit`, a field edited in the inline row is saved to the record with the same request the panel sends                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-013          | On a phone read as rows, an inline record is drawn under its item and before the next one, with no sideways scroll                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-014          | Below `md`, a grid whose rows open the `rowExpand` panel keeps its action columns and their buttons still act on the row, a tap on the row still opens the panel, while a grid whose rows open an author-declared `onRowClick` still drops them | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-015          | A grid over a table that tracks reading draws the rows its reader has not read as unread, and the rows she read without the marker                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-016          | Opening a row in the panel marks its record read once, and the row loses its unread marker, while a panel over a table that does not track reading marks nothing                                                                                | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-017          | A grid that declares no columns over a table that tracks reading builds one column per field and none for the read state, which only the row marker shows, and its panel offers no control for it                                               | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-018          | On tables that do not track reading, no row is drawn as unread: a field named `unread` keeps its column when the grid declares none, and a row whose count named `unread` is above zero carries no marker                                       | ✅     |
| APP-PAGES-DATATABLE-ROWEXPAND-019          | A create panel, a panel opened on a record that does not exist, and an inline expand mark nothing, while the next panel opened on an unread row marks it alone                                                                                  | ✅     |

### A json field in a derived expand (`-008`, DEC-466)

An expand derived from the table hands every field to the panel as an input, and an input prints an object as "[object Object]". A hand-wired drawer reads such a field through `renderAs`. The derived expand sets `renderAs: key-value` for a `json` field — read-only, one `key: value` line per key — rather than growing a per-field option of its own (`rowExpand.fields` stays a list of names). Pointer: the field-list synthesis that builds the drawer fields for `rowExpand`.

### Drawn under the row (`placement: inline`, `-009` … `-013`)

A list read as a timeline — what happened to an app, each entry carrying a report — loses its point when the record panel covers it. `rowExpand.placement` chooses where the expanded record is drawn: `drawer`, the default, opens the panel beside the grid; `inline` draws the same record as one full-width row directly under the expanded row. Same derived or declared `fields`, same `canEdit` and `title`, same field permissions, drawn from the record the grid already holds, so no request is added.

An inline row answers to a toggle on its row carrying `aria-expanded` (Enter and Space), because once the content lives inside the table a row click is no longer a discoverable way in. The expanded row is a `row` with one cell spanning every column, so a screen reader keeps the table structure. `single` (default `true`) closes the previously expanded row; `false` lets several stay open. An expanded row survives a `poll` or `realtime` re-read while its record is still on the page, and closes when it is not. On a phone read as rows it is drawn under the item.

Out of scope: authored (not derived) content in the expanded row, and nested grids.

### Action columns on a phone (`-014`)

Below `md` a grid with somewhere to open a row drops its action columns, because the actions are meant to be reachable from what the row opens. The open target that justifies the drop is an author-declared `onRowClick` or a navigate-only Open item. The panel `rowExpand` builds holds only fields, so a grid whose only open target is its `rowExpand` panel keeps its action columns, reached by scrolling sideways, and a tap on the row still opens the panel. Pointer: `src/presentation/islands/data-table/island/phone-row-open.ts` (`phoneRowOpen`).

### An inbox: rows read or unread (`-015` … `-019`, DEC-1572)

A table declaring `readTracking: true` gives each record its own read state per signed-in reader (`US-RECORDS-API-READ-STATE`), and a grid over it, bound to the table or to one of its views, is an inbox with nothing more declared. The server tells the grid that its table tracks reading; only then is `unread` read as the reader's state, so on a table that does not track reading no row is drawn unread, whether it holds a field named `unread` or a relationship count named `unread` above zero (`-018`). A grid that declares no `columns` takes its columns from the table's declared fields, so neither the read state nor a relationship count is ever one of them (`-017`); only a grid whose reader may read none of the table's fields falls back to a row's keys, and there the read state of a tracking table is still left out. Each row whose record carries `unread: true` for its reader is drawn unread: `data-unread="true"` on the row, a heavier text weight, and a visually hidden "Unread" in its first cell, in the page's language; a read row carries none of them, on desktop rows and phone rows alike. No page key reads the value: a column naming `unread` is still refused as an unknown field, `cellStyle` matches a column's own value, and `rowColorField` needs a select field's option colours.

The row-expand panel bound to such a table sends the existing `POST /api/tables/:table/records/:id/read` once per open, after its record read answered `200` (never on a `404`, never on a create panel, `-019`; the server tells the panel the table tracks reading, the panel never probes), then announces `sovrium:crud-success` for the table so the grid re-reads and the row loses its marker. A hand-wired record drawer bound to the table behaves the same. An `inline` expand marks nothing, and marking a record unread from the page is left to an author's `fetch` action on `DELETE …/read`.

### E2E spec ID → file mapping

| Spec ID range                                                                         | Spec file                                                   |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| APP-PAGES-DATATABLE-ROWEXPAND-001 .. -019 + -REGRESSION, -REGRESSION-2, -REGRESSION-3 | `specs/pages/data-components/data-table/row-expand.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/row-expand.ts` → `DataTableRowExpandConfigSchema` (the `boolean | object` union) and `DataTableRowExpandSchema` (the object form). Wired into `dataTableFields` as `rowExpand`.
- **Validation**: `…/data-table/schema.ts`. `validateRowExpand` carries the two structural refusals and runs for system-source bindings too, since both are decidable without a table; the `fields[]` existence check lives with the other field references in `validateDbTableColumns`.
- **The derivation is shared.** `resolveRecordDrawerFieldProp` / `resolveRecordDrawerFields` (`src/presentation/render/props/resolve-record-drawer-fields.ts`) turn a table binding into `{ name, type, label?, description? }` entries, sharing `resolveSourceTable` with the grid's own derivation; `rowExpand` filters and orders them by `fields` when declared.
- **The panel is a `record-drawer`, materialised rather than authored.** The island opens on a `sovrium:open-drawer` event carrying `{ id, record }` (and self-opens on a `?record=<id>` deep link), renders `role="dialog"` named "Détail de l'enregistrement" by default with `props.title` overriding, labels each editable control with `aria-label={field.label ?? field.name}`, and renders read-only entries as `data-field`-tagged value spans. `rowExpand.title` maps onto that accessible name and `canEdit` onto the existing read/edit split, so no second rendering path exists. The synthesis lives in `src/presentation/render/props/resolve-row-expand.ts`, consumed by the `table` dispatch entry: the drawer host is rendered as a SIBLING of the grid, never a child, because the grid island renders into its own host and would discard a drawer nested inside it.
- **The click seam is `performRowAction` / `hasRowAction`** in `…/data-table/data-row.tsx`. `rowIsClickable` and the `tabIndex: 0` + `onKeyDown` pair are both keyed off `onRowClickAction !== undefined`: `rowExpand` resolves into that very prop, so an expanding row is a row carrying a row action and keeps its focusability and its Enter route by construction.
- **The selection checkbox stops its own click**, as an editable cell does, through `…/data-table/cell-click.ts`, so ticking a row never fires the row's action (`-004`).

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-KEYBOARD-NAV: Keyboard cell navigation

**As a** developer,
**I want to** a grid to carry one keyboard cursor over its cells,
**so that** an operator can read and retype a column of records without ever reaching for the mouse.

### Overview

The grid carries one cell cursor, so it is a single tab stop however many cells it holds. Enter/F2
open the cell editor and Tab inside it moves one cell right (`use-inline-save-wiring.ts`).

The contract is a single roving cursor: cells carry `tabindex="-1"` and only
the cursor carries `tabindex="0"`; Arrow keys move it without scrolling the
page; Home/End bound it to the row; PageUp/PageDown move a viewport of rows
and clamp at the edges; Enter commits and drops one row; Escape cancels and
keeps the cursor; Tab/Shift-Tab are exact inverses and Tab at the row end
wraps to the next row's first editable cell; and the grid's ARIA roles are
unconditional rather than gated on `aria-label`.

### Configuration

The cursor is unconditional behaviour of every `table`, not something an author declares.

```yaml
type: table
dataSource: { table: deals }
columns:
  - { field: name, editable: true }
  - { field: company }
  - { field: amount, editable: true }
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                         | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-KEYNAV-001        | ArrowDown/ArrowUp move the cursor one row without scrolling the page                                                                                              | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-002        | ArrowRight/ArrowLeft cross read-only columns rather than skipping them                                                                                            | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-003        | Home and End jump to the first and last cell of the SAME row                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-004        | PageDown/PageUp move a viewport of rows and clamp at the first/last row                                                                                           | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-005        | The cursor stops at the grid edges and never wraps                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-006        | Enter commits the edit, writes it, and drops the cursor one row                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-007        | Escape cancels the edit, writes nothing, and keeps the cell as the cursor                                                                                         | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-008        | Shift-Tab is the exact inverse of Tab                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-009        | Tab at the row end wraps to the first editable cell of the next row                                                                                               | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-010        | The grid is a single tab stop; only the cursor carries `tabindex="0"`                                                                                             | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-011        | `role="grid"` / `role="gridcell"` / `aria-selected` do not wait on `aria-label`                                                                                   | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-012        | A slow write closes only the cell it was saving, never the next cell's editor                                                                                     | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-013        | A row action pressed from the keyboard keeps the focus on that row's button once its success has been read back into the grid, so a second Enter presses it again | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-014        | When the row read back no longer offers the action that was pressed, the focus stays in that row rather than falling to the page                                  | ✅     |
| APP-PAGES-DATATABLE-KEYNAV-REGRESSION | An operator retypes a column of deals using only the keyboard                                                                                                     | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                        | Spec file                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-KEYNAV-001 .. -012 + -REGRESSION | `specs/pages/data-components/data-table/keyboard-cell-navigation.spec.ts` |

### Implementation References

- **Schema**: none. This is behaviour of the `table` island, not a declared option.
- **Cursor state**: client-only state in the island (row id + field), read by `data-row.tsx` to decide which `<td>` gets `tabindex="0"` and `aria-selected="true"`.
- **Key handling**: a `keydown` listener scoped to the table root (not per-cell), so it can `preventDefault()` the browser's own scroll on Arrow/Home/End/PageUp/PageDown.
- **ARIA**: `resolveTableAria` (`table-content.tsx`) sets the grid role and `role="gridcell"` unconditionally; `aria-label` controls only the accessible NAME.
- **The cursor sits beneath the editors**: it reclaims focus after a commit or a cancel.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-FILL-HANDLE: Fill handle and range selection

**As a** developer,
**I want to** a grid to offer a drag-to-fill handle over a rectangular cell range,
**so that** repricing or renaming a column of records is one drag instead of one edit per row.

### Overview

The range is a 2-D rectangle of cells, not a range of rows. Paste is a separate gesture: it opens a
preview dialog that CREATES records.

A value the destination column cannot hold is REFUSED AND NAMED, never silently written as a string.

The contract: Shift-click / Shift-Arrow builds a rectangular cell range; an editable cell's
bottom-right corner carries a fill handle; dragging it previews the span without writing; releasing
writes one record per row in the dragged span, coerced per destination column; a cell the coercion
refuses is named in the error and the rest of the fill still lands; and a double-click on the handle
fills down to the last row that has a value in the neighbouring column.

### Configuration

Fill and range selection are unconditional grid behaviour, the same way copy/paste are.

```yaml
type: table
dataSource: { table: deals }
columns:
  - { field: name, editable: true }
  - { field: company, editable: false }
  - { field: amount, editable: true }
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                               | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-FILL-001        | An editable cell carries a fill handle; a non-editable one does not                                                                                     | ✅     |
| APP-PAGES-DATATABLE-FILL-002        | Dragging the handle previews the span without writing anything                                                                                          | ✅     |
| APP-PAGES-DATATABLE-FILL-003        | Releasing the handle writes one record per row in the dragged span, and no further                                                                      | ✅     |
| APP-PAGES-DATATABLE-FILL-004        | Dragging across columns coerces the value per destination column                                                                                        | ✅     |
| APP-PAGES-DATATABLE-FILL-005        | Double-clicking the handle fills to the end of the neighbouring column                                                                                  | ✅     |
| APP-PAGES-DATATABLE-FILL-006        | A refused cell is named in the error and the rest of the fill still lands                                                                               | ✅     |
| APP-PAGES-DATATABLE-FILL-007        | A non-editable column carries no fill handle                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-FILL-008        | Shift-click / Shift-Arrow builds a cell RECTANGLE, not a row range                                                                                      | ✅     |
| APP-PAGES-DATATABLE-FILL-009        | A grid opens no editor on a cell a lock rule keeps from changing, and a fill or a paste across a locked cell saves nothing and shows the rule's message | ✅     |
| APP-PAGES-DATATABLE-FILL-REGRESSION | An operator normalises a column of deals with the fill handle                                                                                           | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                      | Spec file                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-FILL-001 .. -008 + -REGRESSION | `specs/pages/data-components/data-table/fill-handle-and-range-selection.spec.ts` |

### Implementation References

- **Schema**: none — behaviour of the `table` island.
- **Range selection** is a case of `use-clipboard-copy.ts`'s selection type: `{'none'} | {'cell'} | {'rows'} | {'range'}`, where `range` carries the anchor and focus cell coordinates.
- **One coercion function**, shared with paste and with the inline editors.
- **The handle and preview in the DOM**: `[data-fill-handle]` on the cursor cell, `td[data-fill-preview]` on cells inside the dragged (unreleased) span, and `td[aria-selected="true"]` for the committed range.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-ADD-ROW: Inline add row

**As a** developer,
**I want to** a grid to offer a trailing row that creates a record on its first commit,
**so that** adding several records is a fast, keyboard-native flow instead of a modal per record.

### Overview

A trailing row, always last in `<tbody>` and above the summary, exists whenever the current role
`canCreate` — the grid's one create gate — so it is ABSENT (not disabled) for a role that cannot
create. Typing into it and committing creates a real record and the grid grows a FRESH trailing row.
Escape discards an unsaved draft. A missing required column refuses the commit, names the column,
and keeps what was already typed. A `relationship` column in the trailing row opens the SAME record
picker the grid's relationship cell editor uses. On a grouped grid, each group gets its own trailing
row, prefilled with the value that drives the grouping.

### Configuration

`canCreate` is the table-permission-derived gate; the trailing row is unconditional presentation of
that same permission.

```yaml
type: table
dataSource: { table: deals }
groupBy: { field: stage, direction: asc }
columns:
  - { field: name, editable: true }
  - { field: company, editable: true } # a `relationship` column
  - { field: amount, editable: true }
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                      | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-ADDROW-001          | A trailing row sits last in `<tbody>`, above the summary footer                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-ADDROW-002          | Typing then committing creates a record and grows a fresh trailing row                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-ADDROW-003          | Escape discards the unsaved row without writing anything                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-ADDROW-004          | A missing required field refuses the commit, names the column, and keeps the draft                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-ADDROW-005          | A `relationship` column opens its record picker in the trailing row                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-ADDROW-006          | `canCreate: false` removes the trailing row entirely: absent, not disabled                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-ADDROW-007          | A grouped grid gets one trailing row per group, prefilled with the group's value                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-ADDROW-008          | A `code` column in the trailing row accepts a multi-line snippet                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-ADDROW-REGRESSION   | An operator adds records inline, grouped and linked, without leaving the trailing row                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-ADDROW-009          | The trailing row offers an input only for a field its reader may write                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-ADDROW-REGRESSION-3 | The trailing row offers only what its reader may write                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-ADDROW-010          | An empty table's grid, to a reader who may create, carries in its empty state a button named for the record (« New supplier », else « New record ») that opens the trailing row, ready to type | ✅     |
| APP-PAGES-DATATABLE-ADDROW-011          | The empty state carries no create button for a reader who may not create, nor on a grid a search narrowed to nothing                                                                           | ✅     |
| APP-PAGES-DATATABLE-ADDROW-012          | A line typed in a grid that shows the lines of one record belongs to that record, from the first line on                                                                                       | ✅     |
| APP-PAGES-DATATABLE-ADDROW-013          | A grid whose filter leaves several values possible gives the record typed in it none of them                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-ADDROW-015          | A record typed in a grid that reads through a view takes the values the view leaves possible, the reader herself included, and stays in the grid                                               | ✅     |
| APP-PAGES-DATATABLE-ADDROW-016          | A view that leaves several values possible gives the record typed in its grid none of them, and a value the reader may not write is not sent: the record is created without it                 | ✅     |

### Counting records in a grid that can create

The trailing row is a `<tr>` inside `<tbody>`, so `getByRole('row')` counts it. The row keeps its `role="row"`: it holds a real cell with a real control, and a screen reader that reaches the last row of the grid should find the way to add one there.

**The convention (DEC-177): count records, not rows.** A spec that counts the records a grid shows excludes the two rows that are not records by what they ARE — the header, which has no `td`, and the trailing row, which carries `data-add-row` — never by the words they hold:

```ts
// One locator per record: body rows that hold a field cell and are not the trailing row.
const records = page.locator('table tbody tr:not([data-add-row]):has(td[data-field])')
```

`:has(td[data-field])` also leaves out the group header rows of a grouped grid, which hold no field cell.

A grid that must show no trailing row at all says so in config: a role without create permission gets none (`-006`), and a grid bound to a table `view` is read-only. The rule is stated for template specs in `docs/user-stories/template-apps/README.md` under "Spec conventions".

### The first record of an empty table (`-010`, `-011`)

An empty table's empty state carries the next step itself: a button under the message, named for the record as the record sheet's create heading is (« New supplier » for a table declaring `label: Supplier`, else « New record »), which opens the trailing row with its first control focused, exactly as « + New row » does (`-010`). A reader who may not create sees the message alone, and a grid emptied by a search or a filter keeps its no-results message with no button (`-011`): neither says anything about the table being empty. The button follows the same `canCreate` gate as the trailing row.

### A grid of one record's lines (`-012`, `-013`, DEC-2145)

The lines of an invoice are shown on the invoice's own page by a grid whose filter names it (`invoice` is `$record.id`). A line typed there belongs to that invoice: the place says so, as a group's row says its group (`-007`). Grouping by the invoice does not stand in for it: an invoice with no line yet has no group, so its first line would have nowhere to be typed.

- **Which condition says it.** One the page declares, that must hold, and that leaves one value possible: `eq` on a field of the table itself. `in`, a range, `neq`, a condition inside an `or`, or one read through a link says nothing, and the field stays empty (`-013`).
- **What the person does wins.** When the grid shows that field, what she types in it is kept. What she searched, or narrowed with the filter bar, fills nothing: she is looking for something, not saying where a new record goes.
- **What she may not write is not written.** The value is sent only when she may write the field; the refusal of a required one is the server's.
- **Every road of the grid into a new record**: the trailing row, the button of the empty state (`-010`), and rows pasted into the grid.
- **No key to declare.** The page already says which record the grid is about.
- **After the write.** The line shows in the grid it was typed in, and the totals of the record read from its lines follow, with 0 document loads.

### E2E spec ID → file mapping

| Spec ID range                                                                      | Spec file                                                       |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| APP-PAGES-DATATABLE-ADDROW-001 .. -013 + -REGRESSION, -REGRESSION-2, -REGRESSION-3 | `specs/pages/data-components/data-table/inline-add-row.spec.ts` |

#### `-008`: the trailing row opens the code editor, like rich text

A `code` column in the trailing row opens the same CodeMirror surface an EXISTING row's `code` cell
opens — `code` is in `OPENS_ON_CLICK` in `src/presentation/islands/data-table/add-row.tsx`, beside
`rich-text` and the pickers — so a query can be created with a second line as it can be corrected
with one.

Four consequences follow:

1. **The resting verb SPLITS.** `code` and `rich-text` are written rather than chosen from, so both
   read **`Write <label> …`** where every other picked control reads `Pick <label> …`. You pick a
   record, a person, a date, a choice or a file; you WRITE prose and code. The two sets are
   `OPENS_ON_CLICK` and `WRITES_PROSE` in `add-row.tsx`, and a widget joining the first belongs in
   exactly one camp of the second.
2. **Enter does not commit the row from that cell** — it inserts a newline, because the keystroke
   belongs to the surface. The row's keyboard contract is therefore deliberately non-uniform.
3. **Escape KEEPS the draft** in the code editor where it DISCARDS the whole row everywhere else
   here, `-003` included (`code-editor.tsx` says why: a statement is worse to lose than a token).
   `rich-text` does the same, so the divergence follows the surface, not the column type.
4. **Tab does not advance from a picked control**, as `APP-PAGES-DATATABLE-CELLEDITOR-009` records.

### Implementation References

- **Schema**: none — behaviour of the `table` island.
- **DOM contract**: `tr[data-add-row]` for the trailing row, a `role="button"` named "+ New row"/"+ New record" for its resting trigger, `td[data-field]` cells once activated — mirroring the naming already established for `[data-fill-handle]` and `td[data-fill-preview]` in the fill-handle story.
- **The relationship editor is shared.** The trailing row's relationship cell mounts the SAME `RecordPickerEditor` the grid uses for an existing row (`editors/record-picker-editor.tsx`).
- **Group prefill** reads the group's own value off the same `data-group-value` the grouped body carries (`group-body.tsx`) — the trailing row's initial draft is seeded from it, not typed by the reader.
- **`canCreate`** is resolved once for the grid; the trailing row is presentation of that SAME boolean, not a second permission check.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-RECORD-PICKER: Record picker

**As a** developer,
**I want to** a `relationship` column to render the same searchable picker wherever it appears,
**so that** linking a record is never a raw numeric id typed into a text box.

### Overview

A relationship field reads and edits the same way on every surface that binds it: a picker that
searches the related table on the field's declared `displayField`, stores the foreign key,
distinguishes a failed load from an empty one, and offers to load more past its first page. A
read-only relationship field shows the resolved display value, never the raw id.

`allowMultiple` on `RelationshipFieldSchema` drives multi-candidate selection in the picker.
`allowCreate` and `maxLinked` are properties of the same field (DEC-130).

### Configuration

A `relationship` column resolves to the `record-picker` widget by field type, on a form as on a
grid.

```yaml
type: form
dataSource: { table: deals }
action: { type: crud, operation: create, table: deals }
# `company` (type: relationship, relatedTable: companies, displayField: name)
# is auto-derived from the table — no per-field `control` needs to be named.
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                     | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-PICKER-001        | A `relationship` column renders a searchable picker on a `form`, not a text box                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-PICKER-002        | A read-only relationship field shows the resolved value, not a disabled text box with the raw id                                                                                              | ✅     |
| APP-PAGES-DATATABLE-PICKER-003        | A related table larger than the page offers to load more, in place                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-PICKER-004        | A failed candidate load reads differently from an empty result                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-PICKER-005        | `allowCreate` turns the typed text into a related record and links it in one step                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-PICKER-006        | A create the related table refuses names the blocking column, in the picker                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-PICKER-007        | The create affordance is absent, not disabled, for a role that cannot create the related record                                                                                               | ✅     |
| APP-PAGES-DATATABLE-PICKER-008        | A picker at its `maxLinked` cap stops inviting a search it would refuse                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-PICKER-009        | A write past `maxLinked` is refused server-side and names the field                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-PICKER-010        | The link cap holds on the batch write paths, not only the single-record ones                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-PICKER-011        | The arrow keys move the highlight through the suggestions of a relationship field on an edit form, one suggestion at a time                                                                   | ✅     |
| APP-PAGES-DATATABLE-PICKER-012        | Enter with the suggestions open picks the highlighted one and does not submit the form, after Clear too, and saving stores that link                                                          | ✅     |
| APP-PAGES-DATATABLE-PICKER-013        | Escape closes the suggestions without submitting the form or changing the link                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-PICKER-014        | A sheet whose first field is a relationship opens with its suggestions closed; typing opens them                                                                                              | ✅     |
| APP-PAGES-DATATABLE-PICKER-015        | In a sheet, the suggestions sit on a popover surface (background, border, shadow) above the fields that follow                                                                                | ✅     |
| APP-PAGES-DATATABLE-PICKER-016        | A sheet opened to add a contact offers to create the company typed when it does not exist, comes back with it chosen and what was typed kept, and saves the contact tied to it                | ✅     |
| APP-PAGES-DATATABLE-PICKER-017        | The form that changes a contact offers the same creation, and saves the contact tied to the company created                                                                                   | ✅     |
| APP-PAGES-DATATABLE-PICKER-018        | In a sheet, the creation is offered beside companies that only resemble the name typed, and not when one has that name, whatever its case                                                     | ✅     |
| APP-PAGES-DATATABLE-PICKER-019        | A form and a sheet offer no creation to a reader who may not add the related record, while they offer it to one who may                                                                       | ✅     |
| APP-PAGES-DATATABLE-PICKER-020        | A creation the related table refuses names the field it lacks, creates nothing, and leaves the sheet as it was typed                                                                          | ✅     |
| APP-PAGES-DATATABLE-PICKER-021        | In a sheet, the arrow keys reach the creation row and Enter creates the record without saving the sheet                                                                                       | ✅     |
| APP-PAGES-DATATABLE-PICKER-022        | A record of exactly the name typed is offered, and its creation is not, however many records resemble it: in a sheet, a form and the grid                                                     | ✅     |
| APP-PAGES-DATATABLE-PICKER-023        | A picker offers a creation only once it has searched for the name typed, never while it still shows the answer to an earlier one: in the grid and in a picker that stands alone, as in a form | ✅     |
| APP-PAGES-DATATABLE-PICKER-REGRESSION | A form links a record and a large related table can be paged through                                                                                                                          | ✅     |

### The keyboard, and the picker in a sheet (`-011` … `-015`)

The control is a `combobox` with a `listbox` of `option`s, so it owes the reader the combobox keyboard pattern: ArrowDown and ArrowUp move a highlight through the suggestions, Enter accepts the highlighted one, Escape closes the list. Enter while the list is open belongs to the list: it never submits the form.

Drawn in a `sheet`'s record form, the list is a popover with its own surface like the other selects, and focus alone does not open it: typing, ArrowDown or a click does.

### Creating the related record without leaving the form (`-016` … `-021`)

Adding a contact and their company is one job. Where the company does not exist yet, a picker that finds nothing sends the person away, and what she had typed is lost.

`allowCreate` on the link says that the app wants this. The grid's cell, its new row, the standalone picker, the sheet that adds a record and the form that changes one follow the same rules:

- **At once, by its name.** The company is created when the row is chosen, by its name alone, and stays if the contact is then abandoned. A second form inside the first is not opened: the company's details belong on its own page.
- **Beside what resembles it.** Typing "Nordic" offers "Nordic Timber" and the creation of "Nordic". A company of exactly that name is offered alone.
- **Judged on the server.** Whether the reader may create one is worked out as the page is drawn, and the write is checked again. A reader who may not sees no row, not a disabled one.

A form open to visitors (`forms[]`) offers no creation: a visitor would be writing into a table the form does not name.

### Never a second record of the same name (`-022` and `-023`)

The creation is offered only for a name the table does not hold (DEC-2133):

- **Past the first records found (`-022`).** Whether a record has that name is a question for the whole table, among the records the reader may read and the link offers, not for the twenty loaded so far. The record that has it is in the list without loading more.
- **While the search has not caught up (`-023`).** For the moment between a key and its search, a picker still holds the answer to what was typed before. It waits for the new answer before it offers to create.

Two names are the same whatever their letter case and accents: typing "ecole" finds "École". Any other difference makes another name, so "C#" can be created beside "C".

### E2E spec ID → file mapping

| Spec ID range                                        | Spec file                                                      |
| ---------------------------------------------------- | -------------------------------------------------------------- |
| APP-PAGES-DATATABLE-PICKER-001 .. -023 + -REGRESSION | `specs/pages/data-components/data-table/record-picker.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/tables/` — the field's `relationship` type, with `allowMultiple`, `allowCreate` and `maxLinked`. The form and the sheet honour the `allowCreate` the grid honours (DEC-2124).
- **Form dispatch**: the form's `record-picker` widget mounts a picker built on the SAME `FetchingPicker` primitive the grid uses (`editors/fetching-picker.tsx`), fetching against `relatedTable`/`displayField` off the field's own metadata.
- **Read-only rendering** resolves the linked record's display column in the form's record-loading path.
- **Paging**: `record-picker-editor.tsx`'s `buildCandidatesUrl` and `use-candidate-search.ts`, whose `hasMore` drives the "Load more" affordance.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-LIVE-REFRESH: Live refresh and realtime

**As a** developer,
**I want to** have a grid show a broken live connection, not just have one,
**so that** an operator never edits a stale grid believing it is live.

### Overview

A signed-in reader's page holds one live connection ([row events](../data-loading/row-events.md)), and the grid renders its state as `data-connection-status`: `reconnecting → connected → reconnecting`.

A connection that stays broken is shown to the reader, not only to the DOM attribute (`-004`), so a
session that expires or a proxy that drops the connection never leaves a grid silently stale.

### Configuration

The grid needs no key: the page carries the connection.

```yaml
type: table
dataSource: { table: deals }
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                            | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-LIVEREFRESH-001          | A grid read by a signed-in reader announces the page connection in the DOM (control)                                                                 | ✅     |
| APP-PAGES-DATATABLE-LIVEREFRESH-003          | A grid read by a visitor who is not signed in has no live connection, and a change made elsewhere does not arrive                                    | ✅     |
| APP-PAGES-DATATABLE-LIVEREFRESH-004          | A connection stuck reconnecting is visible to the reader, not only to the DOM attribute                                                              | ✅     |
| APP-PAGES-DATATABLE-LIVEREFRESH-REGRESSION   | A signed-in grid announces its live connection, and a broken connection says so                                                                      | ✅     |
| APP-PAGES-DATATABLE-LIVEREFRESH-005          | Two grids on one page showing the same rows of the same table cost one records read between them, and a change made through one of them reaches both | ✅     |
| APP-PAGES-DATATABLE-LIVEREFRESH-REGRESSION-3 | Two identical grids share one read, and an edit made through one refreshes both                                                                      | ⏳     |
| APP-PAGES-DATATABLE-LIVEREFRESH-006          | A grid whose columns are declared editable edits in place only the fields its reader may write; a readable field she may not write keeps its value   | ✅     |
| APP-PAGES-DATATABLE-LIVEREFRESH-REGRESSION-4 | A grid edits in place only the declared columns its reader may write                                                                                 | ✅     |
| APP-PAGES-DATATABLE-LIVEREFRESH-007          | A grid with no `columns` opens no editor on a field its reader may write: editing in place is declared per column                                    | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                                             | Spec file                                                                  |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| APP-PAGES-DATATABLE-LIVEREFRESH-001 .. -006 + -REGRESSION + -REGRESSION-2 + -REGRESSION-3 + -REGRESSION-4 | `specs/pages/data-components/data-table/live-refresh-and-realtime.spec.ts` |

### Implementation References

- **Schema**: none: the page carries the connection
- **One query cache per page (`-005`).** Every island mounts its own React root, and the page has ONE cache shared by all its islands (`src/presentation/islands/runtime/query-client.ts`, `src/presentation/islands/island-client.tsx`); the operator console, which swaps content in place, keeps it across the swap and marks the answers no mounted island still reads as stale (`staleInactivePageQueries` in `src/presentation/islands/runtime/query-client.ts`, called from `src/presentation/islands/navigation/spa-nav-swap.ts`), so a surface the operator returns to remounts from the cached answer at once and refreshes it in the background. One island's refresh does not refetch another: every invalidation in the islands names its query key, and cross-island refresh travels over the `sovrium:crud-success` / `sovrium:refetch` events. `-005` pins both halves: the shared read, and a change made through one grid reaching the other.
- **Visible connection state** reads `props.connectionStatus` off `DataTableViewProps` (`view-props.ts`), the value threaded down to the DOM attribute.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOCALIZED-CHROME: Localized chrome

**As a** developer publishing a grid on a page in French,
**I want to** the words the grid writes itself — its pager captions — and its dates to follow the page language,
**so that** a French reader does not meet English chrome around French column headers.

### Overview

Everything the author writes on a grid is already in the page language, because the author wrote it: column labels, the search placeholder, the empty message. What the grid writes itself follows the page language too.

A grid formats a value by two paths, and both follow the page: a cell rendered by its FIELD type (a `datetime` field with no column format, `-003`), and a value rendered through an AUTHORED column `format` (`datetime`, `short-date`, `long-date`, `yes-no`, `compact`, `relative-date`, `relative-time`).

The contract: on a page whose language is French, the grid's built-in captions are French — its pager's « Page suivante » and « Page précédente » — its authored date formats read day first with the month in French, `yes-no` answers « Oui » / « Non », `relative-date` reads « il y a 3 jours », and `compact` abbreviates the French way (« 13 k »); on any other language they stay English. French and English are the two languages Sovrium ships its own interface in; a page in another language keeps the English captions until one is added.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                               | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-LOCALE-001          | Should caption the grid controls in the page language on a French page                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-LOCALE-002          | Should keep the English captions on an English page                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-LOCALE-003          | Formats a datetime cell in the page language on a French page                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-LOCALE-004          | Formats a datetime cell in English on an English page                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-LOCALE-005          | Renders a datetime column format in the page language on a French page                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-LOCALE-006          | Renders short-date and long-date column formats in the page language on a French page                                                                                   | ✅     |
| APP-PAGES-DATATABLE-LOCALE-007          | Answers a yes-no column format in the page language on a French page                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-LOCALE-008          | Abbreviates a compact column format in the page language on a French page                                                                                               | ✅     |
| APP-PAGES-DATATABLE-LOCALE-009          | Renders every authored column format in English on an English page                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-LOCALE-010          | Phrases a relative-date column format in the page language on a French page                                                                                             | ✅     |
| APP-PAGES-DATATABLE-LOCALE-011          | Formats a datetime cell of an auto-generated column in the page language                                                                                                | ✅     |
| APP-PAGES-DATATABLE-LOCALE-012          | Renders a date field cell as a localized calendar date that keeps its day west of Greenwich                                                                             | ✅     |
| APP-PAGES-DATATABLE-LOCALE-013          | Formats a date-valued formula cell in the page language rather than the browser language                                                                                | ✅     |
| APP-PAGES-DATATABLE-LOCALE-REGRESSION   | A French reader sees the grid chrome and its dates in French, an English reader in English                                                                              | ✅     |
| APP-PAGES-DATATABLE-LOCALE-014          | A `short-date` of the current year is written as day and month only, in the order and the month names of the page language, and a date of any other year keeps its year | ✅     |
| APP-PAGES-DATATABLE-LOCALE-REGRESSION-2 | A reader sees the dates of this year as day and month in their own language                                                                                             | [ ]    |
| APP-PAGES-DATATABLE-LOCALE-015          | A `time-ms` column writes the time of day to the millisecond, `HH:mm:ss.SSS` on a 24-hour clock, in the operator timezone                                               | ✅     |
| APP-PAGES-DATATABLE-LOCALE-REGRESSION-3 | An operator orders the lines of one second by their milliseconds (split regression)                                                                                     | ✅     |

### The time of day to the millisecond (`-015`, DEC-466)

A log or an event stream lands several lines within a second. `format: 'time-ms'` writes `HH:mm:ss.SSS` on a 24-hour clock in every language, in the operator timezone the other date formats use. It belongs to the `format` vocabulary, beside `short-date`, `long-date` and `datetime` (`ColumnFormatSchema`, and `formatCellValue` in `src/domain/models/app/tables/cell-value-format.ts`).

### A date of this year does not repeat the year (`-014`)

The year of a date in the current year is noise in a column of them. `short-date` writes the day and the short month in the page language's order — `Intl.DateTimeFormat(<page language>, { day: 'numeric', month: 'short' })` — and adds the year only when the date is in another year: « Sep 22 » and « Mar 5, 2024 » on an English page, « 22 sept. » and « 5 mars 2024 » on a French one. « The current year » is read in the operator time zone, the zone the date itself is printed in. The same format serves a grid cell, a kanban card footer (`APP-PAGES-KANBAN-044`), a list row's metadata (`APP-PAGES-LIST-BIND-020`) and a `record-field`; `long-date` and `datetime` keep their year. The month's short name is the browser's own: a British page reads « 22 Sept » in current Chromium. Pointers: `formatCellValue` in `src/domain/models/app/tables/cell-value-format.ts` and `formatShortDate` in `src/presentation/islands/kanban/footer-formatters.tsx`.

### Every date a grid prints follows the page (`-011` .. `-013`)

`-003` and `-005` pin the two paths a DECLARED column formats by. Three more paths format a date:

- **An auto-generated column** (a grid with no `columns`) formats like a declared one, so a British
  page reads « 15 Mar 2026 » in both. `-011`.
- **A `date` field** prints the calendar date in the page language AND on its own day. The API hands a date over as an instant at UTC midnight, and a local-zone getter west of Greenwich would turn it into the evening before — so a date is formatted in UTC, whatever the reader's zone. `-012` reads it from a Los Angeles browser.
- **A date-valued formula** arrives over JSON as a string and is printed in the page language, not
  in the READER'S browser language. `-013` reads a British page from a French browser.

This is LOCALE only — which language names the month and orders the parts. Which calendar day an
instant falls on in a given city is a separate concern (`SOVRIUM_TIMEZONE`), and none of these
criteria reads or sets a zone beyond pinning that a date-only value never moves. The page language
is `<html lang>`, which an app sets through `languages.supported[].locale` (see
`APP-LANGUAGES-072`).

### E2E spec ID → file mapping

| Spec ID range                                                                      | Spec file                                                         |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| APP-PAGES-DATATABLE-LOCALE-001 .. -015 + -REGRESSION, -REGRESSION-2, -REGRESSION-3 | `specs/pages/data-components/data-table/localized-chrome.spec.ts` |

### Implementation References

- **Schema**: none. The page language is known to the island (`resolvePageLocale`, which the cell renderers use).
- **The column formats** are `formatCellValue` in `src/domain/models/app/tables/cell-value-format.ts`, which receives the page `locale`.
- **The captions** come from a small built-in dictionary keyed by the page language, English by default.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-BINDING: View binding

**As a** developer publishing part of a private table on a page,
**I want to** bind a grid to one of the table's declared views,
**so that** the grid shows that view's rows and columns — and, when the view is public, a visitor with no account can read it at a stable address without the table becoming `read: 'all'`.

### Overview

A list published on a page often comes from a team's working register, which holds columns and rows its visitors must not see. `US-TABLES-VIEWS-PUBLIC` publishes one view of that table; this story puts the view on a page, at an address that does not move.

The stable address is a PAGE, not an engine-served route: an ordinary page with no access rule, holding a `table` component whose `dataSource.view` names the view. The page keeps every page feature (layout, copy, languages, theme); the engine serves no second HTML surface to keep in step with it.

`dataSource.view` is declared on the shared data source, where the decoder reads it.

### The contract

- **The grid reads through the view.** Bound with `view`, the grid fetches `GET /api/tables/:t/views/:v/records` and never the table's own records route; the view's filters, sorts and fields apply on the server.
- **A public view needs no session.** On a page with no access rule, a visitor with no account sees the view's rows and only its columns. Nothing outside the view's `fields` reaches the browser — not in the rendered page and not in the island payload, where the grid's field metadata used to carry every field of the table and its views catalogue.
- **A public view needs no session.** On a page with no access rule, a visitor with no account sees the view's rows and only its columns. Nothing outside the view's `fields` reaches the browser — not in the rendered page and not in the island payload.
- **A non-public view refuses a visitor like any private data.** Bound to a view open only to signed-in roles, the grid shows a visitor its error state and no data; a signed-in reader still sees it.
- **Mistakes are refused when the config loads.** A `view` naming no view declared on the bound table (by id or name), `view` beside a system read endpoint, and `view` on a component that does not read through it (a kanban board shares the data source schema) are each refused rather than ignored — an ignored `view` would serve the whole table to a reader the author meant to narrow.
- **Relationship labels follow the guest rule.** A relationship column on a public view shows its label only when the related table is readable by everyone; otherwise the stored key stays.

### Configuration

```yaml
pages:
  - name: campaigns
    path: /campaigns # no access rule: visitors without an account may open it
    components:
      - type: table
        dataSource:
          table: campaigns
          view: open_campaigns # declared { public: true } on the campaigns table
        columns:
          - { field: name, label: Campaign }
          - { field: status, label: Status }
          - { field: deadline, label: Deadline }
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                              | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATATABLE-VIEWBIND-001          | A signed-out visitor on a page with no access rule sees only the fields and rows of the public view                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-002          | A view-bound grid lets a reader the table lets write create and edit, offers a reader without write access neither, and offers no export or realtime connection                                        | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-003          | A view binding naming no declared view, or a component that does not read records through it (a form), is refused when the config loads, while every data component that reads a table may bind a view | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-004          | A grid bound to a non-public view shows a signed-out visitor its error state and no data                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-005          | A relationship column on a public view shows its label only when the related table is readable by everyone                                                                                             | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-REGRESSION   | A visitor with no account reads a public view on a page, read-only, and nothing past it                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-006          | A summary row on a view-bound grid totals the rows the view returns, not the table's rows and not a placeholder                                                                                        | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-REGRESSION-2 | A visitor reads a public view with its total                                                                                                                                                           | [ ]    |
| APP-PAGES-DATATABLE-VIEWBIND-007          | A view-bound grid names only the fields of its view its reader may read — no header and no field list entry for a field the view route masks                                                           | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-008          | A view-bound grid over a table whose list admits its reader no row is drawn exactly as the same grid bound to the table: the page names neither the view, its fields and filter, nor a row             | ✅     |
| APP-PAGES-DATATABLE-VIEWBIND-REGRESSION-3 | A view-bound grid names only what its reader may read                                                                                                                                                  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                        | Spec file                                                     |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| APP-PAGES-DATATABLE-VIEWBIND-001 .. -008 + -REGRESSION, -REGRESSION-2, -REGRESSION-3 | `specs/pages/data-components/data-table/view-binding.spec.ts` |

### A total over the view, and why export stays off (`-006`)

A summary is a read of the rows the view returns, so it is computed over them. Export stays off, as `-002` pins: the export route reads the table, not the view. Where an export is needed, bind the grid to the table with a filter (DEC-197). Pointer: the summary query of the grid island reads the view's records route when the binding names a view (`src/presentation/islands/data-table/`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` — `view` on the shared `DataSourceSchema`. The reference check (unknown view, `view` with `system`, `view` on a component that reads no records through it) is a sibling `*-validation.ts` run from the semantic checks of the shared decode pipeline, so `validate`, `start` and `build` agree.
- **Island payload**: `resolveDataTableInputs` in `src/presentation/render/props/type-specific-props-builder.ts` narrows the field list and `fieldMeta` of a view-bound grid to `view.fields` and forwards no views catalogue. The record drawer and row expansion resolve their own fields from the source table.
- **Fetch**: the grid's query hook calls the typed view-records route when the binding names a view.
- **Depends on** `US-TABLES-VIEWS-PUBLIC` for the anonymous path and the envelope.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-GENERIC-GRID: Generic grid

**As a** developer whose app declares many tables,
**I want to** have one grid that reads well over any table without my labelling, grouping or arranging it,
**so that** a reader — and the operator console's Records page, which derives its columns from whichever table the address names — gets readable headers, their own grouping and row height (kept across visits for a signed-in reader), the selection beside the pager, an empty state in the table's own words, and a usable grid on a narrow screen.

### Overview

One grid serves every table an app declares, the operator console's Records
page included, so what it shows has to come from the config and nothing else.
Six rules, each a criterion:

- **Headers read like words** (`-127`, `-128`). A header is the column's `label`, else the field's
  `label`, else the field name made readable by the same rule a generated form control uses
  (`unit_price` → `Unit Price`, `supersededBy` → `Superseded By`). The raw name is an internal
  identifier, and a grid that derives its columns (`columnsFrom: table`) has no page author to label
  them.
- **Grouping, hidden fields and row height are the reader's**
  (`-129`, `-130`, `-150`). The bottom bar offers `Group by` (one choice per column of
  type single-select, status, checkbox, single-line-text, user or date, plus
  `None`), `Hide fields` (one checkbox per column) and `Row height` (Short,
  Medium, Tall, Extra tall). For a signed-in reader the choice is kept across
  visits (DEC-1623): stored in one request half a second after her last change,
  and `Reset view` returns the grid the config declares. A visitor without an
  account keeps it for the visit, and nothing is sent for him. `Extra tall` exists
  only as a reader's choice; `rowHeight` in config keeps its three values.
- **The bottom bar holds the pager and the selection** (`-131` … `-133`). A grid
  that paginates or selects draws a 36 px bar under its rows whatever its
  `layout`. Its left half reads the range; once rows are checked it reads
  `3 selected`, `Export selected`, `Delete` (only for a reader who may delete
  the table's records) and the grid's `bulkActions`. Nothing is drawn above the
  grid for a selection. `Delete` asks inline, as a bulk action's `confirm` does.
- **An empty table says so in the table's own words** (`-134`):
  `Suppliers has no records yet`, from the table's plural label, else its name
  made readable (`price_lists` → `Price Lists`). A declared `emptyMessage` wins.
- **A narrow screen keeps the row's name in view** (`-135`). Below 1280 px the
  first data column is pinned while the rest scrolls, with a shadow on its edge
  once scrolled; on a phone a tap on a row opens the drawer the grid's
  `onRowClick` names.
  A grid wider than its container keeps its first data column and its
  trailing actions column in place at any screen width, 1440 px included
  (`-143`, `-144`): the row menu sits on the right edge of the scroll region,
  never past the screen.
- **A narrow or crowded grid shows what it cannot draw** (`-136` … `-138`).
  Below 768 px a row opens like its open target, which is the grid's
  `onRowClick` when declared, else the first item of any actions column whose
  action is a `fetch` with `mode: navigate` and that declares no `confirm` and
  no `visibleWhen`. When an open target exists, every actions column is left
  out on that screen and a tap on the row goes to the target; when none exists
  (a column of writes only), the actions column stays and is reached by
  scrolling sideways. On a desktop the actions column is drawn as declared and
  a click on a row's plain text opens nothing. A grid wider than its container
  scrolls inside it, never the page, and draws an affordance on its right edge
  while columns wait there. A cell whose text is cut by its column names the
  whole value in a tooltip when pointed at or reached by keyboard (`-142`), without
  taking the cell cursor's focus handling from it; a cell that fits carries none.
- **Where the view options sit** (`-147`, `-148`, DEC-783). On a phone the three menus fold into one
  `View` menu and the pager reads `1/6` between its two arrows, so the bar is one line. The optional
  key `viewOptions: 'bottom-bar' | 'toolbar'` (default `bottom-bar`) places them: `toolbar` draws
  the same `View` menu at the right end of the toolbar, on the search box's row, and leaves the
  bottom bar to the range, the pager and the selection. A grid draws no search box of its own, so
  the toolbar is the page's: a `role="toolbar"` row whose search box publishes on the channel the
  grid subscribes to, and the grid appends its `View` menu to the end of that row (with no such
  toolbar it draws a row of its own above the rows, `View` at its right end).
- **A column that starts hidden** (`-150`, `-151`). `visible: false` removes a column: it is not
  drawn and `Hide fields` does not list it, so a reader can never bring it back. An operator page
  wants some columns one click away instead — a run's attempt, a connection's creation date.
  `visible: hidden` starts the column as if the reader had unchecked it under `Hide fields`: not
  drawn on arrival, listed there unchecked, drawn with its values once she checks it. A grid must
  start with at least one field column drawn.

Group, hide and row height are not saved views: a view an author declares is switched with the view
switcher (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-SWITCHER`).

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                                                                                                                         | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-127                     | A column header reads the column's `label`, else the field's `label`, else the field name made readable (`unit_price` → `Unit Price`) — never the raw field name                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-128                     | Columns derived from a table (`columnsFrom: table`) and a column over a read endpoint's key name their headers by the same rule: a declared field `label`, else the readable name (`supersededBy` → `Superseded By`)                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-129                     | The grid's bottom bar offers `Group by`, `Hide fields` and `Row height`: grouping by a field draws its group headers, hiding a field removes its column, and a row height sets the rows to Short, Medium, Tall or Extra tall                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-130                     | A grouping, hidden fields and a row height a signed-in reader chooses in the bottom bar come back after a reload and are stored in one request; Reset view returns the configured grid                                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-131                     | A paginated or selectable grid draws its 36 px bottom bar whatever its layout, its left half reading the range (`1–25 of 142`) while no row is checked                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-132                     | Checking rows replaces the left half of the bottom bar with the selection bar — `3 selected`, `Export selected`, `Delete`, then the grid's bulk actions — and nothing is drawn above the grid for a selection                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-133                     | `Delete` asks inline (`Delete 3 records?`) and then removes the checked records; a reader who may not delete the table's records is offered no `Delete`                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-134                     | A table-bound grid with no records and no `emptyMessage` reads `<table plural label> has no records yet`, the table's name made readable when it declares no label, while the controls composed above it stay; a declared `emptyMessage` still wins                                                                                               | ✅     |
| APP-PAGES-DATATABLE-135                     | Below 1280 px the first data column stays pinned while the grid scrolls sideways, with a shadow on its edge once scrolled; on a phone, tapping a row opens the record drawer the grid's `onRowClick` names                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-136                     | Below 768 px a row opens like its open target — the grid's `onRowClick`, else the first actions-column item that navigates (`fetch` with `mode: navigate`, no `confirm`, no `visibleWhen`) — and the actions column is not drawn; a grid with no open target keeps its actions column, and on a desktop a click on a row's text opens nothing     | ✅     |
| APP-PAGES-DATATABLE-137                     | A grid wider than its container scrolls inside it, never the page, and draws an affordance on its right edge while columns are cut off there; once scrolled to the last column, or when every column fits, no affordance is drawn                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-138                     | A cell whose text is cut by its column names the whole value in a tooltip when pointed at; a cell whose text fits carries no tooltip                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-142                     | A cell whose text is cut by its column, reached by keyboard, names the whole value as it does when pointed at, while the cell cursor, its arrow keys and its fill handle keep working                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-143                     | A grid wider than its container keeps its trailing actions column on the right edge of its scroll region: at 1440 px the row menu is in view without scrolling, and it stays put while the grid scrolls sideways                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-144                     | A grid wider than its container keeps its first data column in place while it scrolls sideways at any screen width, 1440 px included; a grid whose columns fit pins nothing                                                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-145                     | A grid that does not page counts its rows in its bottom bar in the plural ("2 rows"), and draws no count at one row unless it names a noun for its rows                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-146                     | A reader who may read no field of the table (a viewer under the built-in defaults) sees every row by its system columns, its created and updated dates in the page language, never a raw timestamp or an object                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-147                     | A grid declaring `viewOptions: toolbar` offers `Group by`, `Hide fields` and `Row height` from one `View` menu at the right end of its toolbar, on the search box's row, each acting as the bottom bar's does, and its bottom bar keeps only the range and the pager                                                                              | ✅     |
| APP-PAGES-DATATABLE-148                     | On a phone the bottom bar stays on one line: the range, a compact pager (`Previous page`, `1/6`, `Next page`) and one `View` menu holding `Group by`, `Hide fields` and `Row height`                                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-149                     | A grid reading a system endpoint (`dataSource.system`) and declaring `viewOptions: toolbar` puts its `View` menu at the right end of the toolbar whose search box publishes on the channel its system source subscribes to (`dataSource.system.bindTo`), not in a row of its own (a one-page grid draws it while a field starts hidden behind it) | ✅     |
| APP-PAGES-DATATABLE-150                     | A column declared `visible: hidden` is not drawn on arrival and is listed unchecked under `Hide fields`; checking it draws the column with its values, a signed-in reader still finds it drawn after a reload (her arrangement is kept), and a column declared `visible: false` is neither drawn nor listed                                       | ✅     |
| APP-PAGES-DATATABLE-151                     | A grid whose every field column is declared `visible: hidden` is refused when the config is read; the same grid drawing one of them is accepted                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-GENERIC-GRID-REGRESSION | A joiner reads quotes by their readable column names, groups and trims the grid, kept across visits, deletes and exports checked quotes from the bottom bar, keeps the first column in view on a narrow screen, opens a quote with a tap on a phone, sees where more columns wait and reads a clipped note in full                                | ✅     |
| APP-PAGES-DATATABLE-152                     | A grid that declares `rowHeight` offers its readers no `Row height` control, in the bottom bar or in the phone `View` menu, while `Group by` and `Hide fields` stay                                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-153                     | In a container about 380 px wide the bottom bar stays on one line, its pager beside the record count, whatever session controls the grid offers                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-154                     | A read the server refuses as malformed (400) offers to clear the refused search instead of a `Retry`, and the pager drops the count of the earlier read; after a server error or a network failure `Retry` still sends the same request again                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-155                     | A grid bound to data that declares `caption` draws it in its bottom bar, on the line of the range or the record count and after it, in text no larger than the range, and gives the table that caption as its accessible description; on a phone the caption stays on screen and the page does not scroll sideways                                | ✅     |
| APP-PAGES-DATATABLE-157                     | A grid declaring `layout: fill` that holds no row at all, not narrowed by a search or a filter, draws a compact empty state instead of an empty frame down its column, with no bottom bar and no scroll edge; the same grid holding rows fills its column and pins its pager                                                                      | ✅     |
| APP-PAGES-DATATABLE-158                     | A grid that flows in a page with a sticky header pins its header row below that header rather than under it, a sort control focused there stays uncovered, and the row still leaves once the grid's last row has passed                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-159                     | A grid declaring no `rowHeight` draws shadcn’s data-table row, the short height of 36px, its Row height control starting on Short, and a reader still picks another height for her visit                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-160                     | The View menu's trigger is 32px high, as shadcn's data-table view options and the toolbar's other controls are, never the pager's smaller button                                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-161                     | A chip too long for its column ends in an ellipsis rather than being cut mid-word, and names its full value; the « +N » chip still counts the chips it hides, and chips that fit are drawn whole with no tooltip                                                                                                                                  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                          | Spec file                                                     |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| APP-PAGES-DATATABLE-127 .. -138, -142 .. -155, -157 .. -161 + -GENERIC-GRID-REGRESSION | `specs/pages/data-components/data-table/generic-grid.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `columns[].visible: hidden` (DEC-801) and `caption` (`static-rows.ts`, DEC-898); `columns[].label`, the field `label` (`src/domain/models/app/tables/fields/field-types/base-field.ts`), `tables[].labelPlural`, `pagination`, `selection`, `bulkActions`, `rowHeight`, `emptyMessage`, `onRowClick` (`src/domain/models/app/pages/components/component-types/data/table/schema.ts`). Decision: DEC-620.
- **Header fallback**: `humanizeFieldName` (`src/presentation/design/string-utils.ts`), the rule a generated form control uses.
- **Related**: `APP-TABLES-FIELD-LABEL-004` (each surface's fallback), `US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-SWITCHER`, `APP-CSV-EXPORT-SELECTED-007`.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-SWITCHER: View switcher

**As a** developer who declared views on a table,
**I want to** have every grid over that table offer those views as a switch above its rows,
**so that** a reader moves between "All quotes", "Open quotes" and "Sent this month" without me writing a page per view.

### Overview

A table's `views[]` are declared in config and served by `GET /api/tables/:table/views`, which lists only the views the caller may open. A grid bound to the table draws them as a row of toggle buttons above its rows — `role="group"` named `Views` — so the views an author declared are reachable from every grid, the operator console's Records page included. Nothing is stored: the switch is the reader's for the visit.

- **The entries.** First `All <table plural label>` (the table read without a view; the label falls back to the table name made readable: `price_lists` → `All Price Lists`), then the declared views the reader may open, the one with `isDefault: true` first and the rest in declaration order, each named by the view's `name`. `All …` is left out when one of the views the reader may open declares no filter: that view already shows every row, and two entries for the same rows say nothing a reader can act on.
- **The active entry** is pressed (`aria-pressed="true"`): the grid's `dataSource.view` when it names one, else the table's default view (`isDefault: true`), else `All …`.
- **A view applies all of itself**: its `fields` (those columns only, in its order), its `sorts` and its `groupBy`. `All …` shows every field of the table, in its own order, ungrouped. A view that names no `fields`, and `All …`, show the columns as the grid's author started them: a column declared `visible: 'hidden'` stays hidden until the reader shows it, and a column she keeps shown stays shown.
- **Switching** re-reads the rows through `GET /api/tables/:table/views/:viewId/records`, so the view's filters and sorts apply on the server; `All …` reads the table's records again.
- **Session-only by default.** A reload opens the grid on its configured view and the address carries no `view`. A grid that opts into the address — its `publishes` carries `url: true` — writes `?view=<viewId>` on a switch and opens on that view when the address names it.
- **No views, no switch.** A table that declares no `views` draws no `Views` group.
- **Sections** (DEC-1527). A view may name a `section`. The views naming none come first, as above; then each section, in the order it first appears among the table's views, as a group named by the section with its heading, its default view first and the rest in declaration order. A section is a heading only: a reader sees it only when she may open one of its views, and the list of views answers each view's `section`.

The group sits in the 40 px row above the grid on a screen at least 1024 px wide.

### Configuration

```yaml
tables:
  - name: quotes
    labelPlural: Quotes
    views:
      - {
          id: sent_this_month,
          name: Sent this month,
          filters: { and: [{ field: status, operator: equals, value: sent }] },
        }
      - {
          id: open_quotes,
          name: Open quotes,
          isDefault: true,
          filters: { and: [{ field: status, operator: equals, value: draft }] },
        }
pages:
  - name: quotes
    path: /quotes
    components:
      - type: table
        dataSource: { table: quotes }
        # Opt into the address: a switch writes ?view=<id>, a reload reads it.
        publishes: { bindTo: quotes, param: quote, url: true }
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-001        | A grid over a table that declares views draws a `Views` group above its rows: `All <plural label>`, then the default view, then the others in declaration order                                                                          | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-002        | A grid whose `dataSource.view` names a view opens with that view's entry pressed                                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-003        | Pressing a view re-reads the rows through that view's records route and the rows narrow to it; pressing `All …` restores every row                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-004        | A switch lasts for the visit only: the address carries no `view`, and a reload opens the grid on its configured view — the table's default view when the grid names none                                                                 | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-005        | A grid whose `publishes` carries `url: true` writes `?view=<viewId>` on a switch, and an address naming a view opens the grid on it                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-006        | A grid over a table that declares no views draws no `Views` group                                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-007        | The first entry names the table by its plural label, else by its name made readable (`price_lists` → `All Price Lists`)                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-008        | A view the reader may not open is not offered                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-009        | A grid that names no view opens on the table's default view (`isDefault: true`): its entry is pressed and its rows come in the view's `sorts`                                                                                            | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-010        | A view that lists `fields` shows those columns only, in the order it lists them                                                                                                                                                          | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-011        | Pressing a view that declares `groupBy` draws its group headers, one per value                                                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-012        | Pressing `All …` shows every field of the table, in the table's order, ungrouped                                                                                                                                                         | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-013        | A grid over a table one of whose readable views declares no filter draws no `All …` entry — that view already shows every row — while a table whose every view filters keeps it first                                                    | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-REGRESSION | A joiner moves between all quotes, open quotes and quotes sent this month from above the grid, and a reload puts the grid back                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-014        | A grid over a table whose views name no default reads its first page at once and once, table-wide, without waiting for the list of views                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-015        | A grid over a table with a default view reads its first page through that view, once, without waiting for the list of views, and never reads the table-wide page                                                                         | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-016        | A grid with `viewSwitcher: false` draws no Views group and keeps the view it is bound to with `dataSource.view`; hiding the switcher restricts nothing, and the table's views stay listed through the API to whoever may read them       | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-017        | Views naming a section are listed under its heading after the views naming none, each section where it first appears, its default view first, the rest in declaration order                                                              | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-018        | A section whose views the reader may not open is not drawn, and its name is not in her page                                                                                                                                              | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-019        | The list of a table's views answers each view's section, for the views the caller may open                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-020        | A view that names no columns shows the grid's columns as the author started them: a column declared `visible: 'hidden'` stays hidden after a view that lists its columns, and back on `All …`                                            | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-021        | A field the reader may not read is never drawn, in a view that names it nor in one that names no columns                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-022        | A column the reader keeps shown stays shown on a view that names no columns, although the author started it hidden                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-023        | A grid that opens a view switcher arrives with its first page drawn in the page, like any grid: its rows are in the page's HTML, its first page and its list of views in the page's data block, and the browser reads neither after load | ⏳     |

### E2E spec ID → file mapping

| Spec ID range                                               | Spec file                                                      |
| ----------------------------------------------------------- | -------------------------------------------------------------- |
| APP-PAGES-DATATABLE-VIEW-SWITCHER-001 .. -023 + -REGRESSION | `specs/pages/data-components/data-table/view-switcher.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/tables/views/view.ts` (`tables[].views[]`, `isDefault`), `tables[].labelPlural` (`src/domain/models/app/tables/table-display-name.ts`), the grid's `dataSource.view` and `publishes.url` (`src/domain/models/app/pages/components/data-source-publishers.ts`).
- **Routes**: `GET /api/tables/:tableId/views` (lists only what the caller may open) and `GET /api/tables/:tableId/views/:viewId/records` (`src/presentation/api/tables/view-routes.ts`).
- **Decisions**: DEC-620, DEC-652; sections DEC-1527 (`views[].section`, `src/domain/models/app/tables/views/section.ts`).

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-LINKS: Links and new tab

**As a** developer publishing a grid whose rows point somewhere else — a campaign and the spreadsheet it is tracked in,
**I want to** make a `url` cell a link and open a row's destination in a new tab,
**so that** a reader who follows a row keeps the app open behind it, and never follows an address that is not a web address.

### Overview

A row's destination can open beside the page rather than replace it, so a reader who opens a campaign's sheet keeps the grid she came from; and a `url` field's address is a link.

**The key is `openInNewTab: true`**, on a `fetch` action in `mode: navigate` and on the row-click `navigate` action. Not `target`: on a fetch action `target` already names the sibling component an `onSuccess.status` fills, and `openInNewTab` is the spelling a page `click` interaction already uses. On a `fetch` action in any other mode it is refused at validate time, naming the mode — a request opens no page, so a new tab has nothing to show.

**A new tab gets no handle on the app.** It is opened with `noopener,noreferrer`, so the page it shows cannot script or redirect the tab that opened it (`window.opener` is `null` there).

**Every navigation checks its address first.** The address a navigation follows — substituted from the row — goes through the one canonical check for URL-valued sinks: a same-origin absolute path or an `http(s)` address, nothing else. Anything else does not navigate, in the same tab or a new one. A `url` field is stored as plain text, so an imported row can hold anything; a value that fails the check renders as text, never as a link.

**An action-column item can be a plain `navigate`.** Beside a `fetch` in `mode: navigate`, an action-column item may be `{ type: navigate, path: … }` — the same client navigate a row click follows. Pressing it follows the path with `$record.*` filled from the pressed row, through the same address check, in the same tab or, with `openInNewTab: true`, in a new tab with no opener. It works the same whether `rowActions.display` draws the row's actions inline or in its `…` menu.

There is no `columns[].link` on a data column: it would be a third spelling of the same thing (a `url` field already links, and an action column already navigates).

### Configuration

```yaml
type: table
dataSource: { table: campaigns }
onRowClick: { type: navigate, path: /campaigns/$record.id, openInNewTab: true }
columns:
  - { field: name, label: Campaign }
  - { field: sheet_url, label: Sheet } # a `url` field: a link opening in a new tab
  - type: actions
    label: Actions
    actions:
      - label: Open sheet
        action:
          type: fetch
          mode: navigate
          url: https://docs.google.com/spreadsheets/d/$record.sheet_id
          openInNewTab: true
      - label: Open
        action: { type: navigate, path: /campaigns/$record.id }
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                           | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-LINKS-001        | A `url` field cell renders as a link that opens in a new tab without a handle on the app                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-LINKS-002        | A `url` field holding a `javascript:` address renders as plain text, never as a link                                                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-LINKS-003        | An action column navigate with `openInNewTab` opens the substituted address in a new tab with no opener                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-LINKS-004        | A row click navigate with `openInNewTab` opens the substituted path in a new tab with no opener                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-LINKS-005        | Validate refuses `openInNewTab` on a fetch action whose mode is not navigate, naming the mode                                                                                                                                       | ✅     |
| APP-PAGES-INTERACTIVE-ACTION-007     | A navigate action whose substituted address is not a web address does not navigate                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-LINKS-006        | An action column navigate item takes the reader to its path, substituted from the pressed row                                                                                                                                       | ✅     |
| APP-PAGES-DATATABLE-LINKS-007        | An action column navigate item with `openInNewTab` opens its substituted path in a new tab with no opener                                                                                                                           | ✅     |
| APP-PAGES-DATATABLE-LINKS-008        | In `rowActions` display `menu`, a navigate menu item follows its path in the same tab or a new one                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-LINKS-009        | A row whose click navigates holds one link, in its first column and named after that column's value, to the record's address: it is the row's one tab stop and Enter follows it, while a click elsewhere on the row still navigates | ✅     |
| APP-PAGES-DATATABLE-LINKS-010        | A row link whose whole address is a field of the row (`url: $record.<field>`, `path: $record.<field>`) opens an address on another site in a new tab with no handle on the app, whether or not `openInNewTab` is declared           | ✅     |
| APP-PAGES-DATATABLE-LINKS-011        | A row link whose whole address is a field of the row follows a page of this app in the same tab, and goes nowhere when the row holds an address of the app that is neither a page nor a stored file                                 | ✅     |
| APP-PAGES-DATATABLE-LINKS-012        | A row value inside a path the config writes (`/sheets/$record.<field>`) is one segment of it; a value that cannot be one segment leaves the row without a link, and a click on it goes nowhere                                      | ✅     |
| APP-PAGES-DATATABLE-LINKS-013        | A row whose click path writes `mailto:` or `tel:` in front of a row value is a link to that one address: a value cannot add a subject, a copy or a second recipient                                                                 | ✅     |
| APP-PAGES-DATATABLE-LINKS-014        | A row action whose address writes `mailto:` or `tel:` in front of a row value sends the reader to that one address                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-LINKS-015        | A subject and a body the config writes in plain words after a `mailto:` address reach the mail program percent-encoded, and what is already encoded is kept                                                                         | ✅     |
| APP-PAGES-DATATABLE-LINKS-REGRESSION | A reader follows a url cell and opens a sheet and a detail page in new tabs, and a script address goes nowhere                                                                                                                      | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                          | Spec file                                                          |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| APP-PAGES-DATATABLE-LINKS-001 .. -015 + APP-PAGES-INTERACTIVE-ACTION-007 + -REGRESSION | `specs/pages/data-components/data-table/links-and-new-tab.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action-fetch.ts` → `FetchActionSchema` (`openInNewTab`, checked against `mode`); `src/domain/models/app/pages/components/action-client.ts` → `NavigateActionSchema` (`openInNewTab`). `src/domain/models/app/pages/components/interactions/click.ts` spells it the same way.
- **Address check**: `src/domain/kernel/url/asset-url-safety.ts` → `toSafeAssetUrl`, at every navigation site: `src/presentation/islands/runtime/action-executor.ts` (`performNavigate`), `src/presentation/islands/data-table/data-row.tsx` (`performRowAction`), and the record button. A new tab is `window.open(safe, '_blank', 'noopener,noreferrer')`.
- **Navigate item**: a `type: navigate` branch in `src/presentation/islands/data-table/row-actions/row-action-handler.ts` (`createRowActionHandler`), following `substituteRecordVars(path, record)` through `followAddress` with the item's `openInNewTab`, as `src/presentation/islands/data-table/row-action.ts` does for a row click.
- **The navigate item is drawn as a button**, so Cmd+click, middle-click and "copy link" do not apply to it.
- **Cell**: a `url` entry in `src/presentation/islands/data-table/cell-renderer-registry.ts`, rendered in `scalar-cell-renderers.tsx` as `<a href target="_blank" rel="noopener noreferrer">`, text when the address fails the check.

---

## Coverage Summary

| User Story                                           | Title                            | Spec Count | Status |
| ---------------------------------------------------- | -------------------------------- | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-001              | Display and Layout               | 41         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-003              | Interactions and Configuration   | 46         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE    | System read-endpoint data source | 20         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-VISIBLE-WHEN     | Conditional action visibility    | 17         | ⏳     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-ACTION-CONFIRM   | Crud action confirmation         | 17         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-VALUE-LABELS     | Column value labels              | 5          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-OAUTH-ACTION     | OAuth action mode                | 4          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-RELATIVE-TIME    | Column relative-time             | 4          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-NO-MATCH         | No-match status                  | 8          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-SERVER-SEARCH    | Server-side search               | 9          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-OPTION-COLORS    | Option colors                    | 35         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-CELL-RENDERERS   | Field-type cell renderers        | 33         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-PAGE-SIZE        | Page size window                 | 19         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOAD-MORE        | Load more                        | 12         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-SUMMARY          | Footer summary aggregates        | 6          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-DISPLAY-CONFIG   | Declared display config          | 6          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-AI-STATUS        | AI refinement status             | 7          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-GROUP-SUMMARY    | Per-group summary aggregates     | 8          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-NESTED-GROUP     | Nested grouping                  | 12         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-EXPAND       | Row expand                       | 19         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-KEYBOARD-NAV     | Keyboard cell navigation         | 14         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-FILL-HANDLE      | Fill handle and range selection  | 9          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-ADD-ROW          | Inline add row                   | 15         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-RECORD-PICKER    | Record picker                    | 23         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-LIVE-REFRESH     | Live refresh and realtime        | 6          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOCALIZED-CHROME | Localized chrome                 | 15         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-BINDING     | View binding                     | 8          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-LINKS            | Links and new tab                | 16         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-TYPE-DEFAULTS    | Type-default formatting          | 12         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-ACTIONS      | Row actions menu                 | 13         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-TABLE-FACETED-FILTER   | Faceted filter                   | 5          | ✅     |
| **Total**                                            |                                  | **464**    |        |

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-COLUMN-PRESENTATION: Column presentation

**As a** developer,
**I want to** render a long value on one line, colour a cell and its chip by meaning, and draw one column's chips differently,
**so that** a table reads cleanly without descendant selectors reaching into its cells.

### Overview

`truncate` keeps a field column on one line at its `width`; `cellStyle[].tone` (`success`, `warning`, `error`, `muted`) colours the cell and what the engine draws inside it; `badgeForm` sets one column's chip form (`filled`, `outline`, `outline-dot`). A table written in the config draws its columns through `tableColumns`, in the order the headers declare.

### Configuration

```yaml
components:
  - type: table
    dataSource: { table: posts }
    columns:
      - { field: title }
      - field: state
        badgeForm: outline-dot
        cellStyle:
          - { when: { eq: Published }, tone: success }
          - { when: { eq: Scheduled }, tone: warning }
  - type: table
    caption: Tonight's bookings
    tableHeaders: [Time, Guest, Covers]
    tableRows:
      - ['19:30', Nadia Benali, '4']
    tableColumns:
      - { className: font-mono }
      - {}
      - { align: right }
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                  | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLE-COLUMN-PRESENTATION-001          | A truncated column keeps a long link on one line within its width, the full value in the cell's tooltip                                                                                    | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-002          | A `cellStyle` tone colours the matching cell and the option chip drawn inside it, and leaves the other rows alone                                                                          | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-003          | `badgeForm: outline` draws one column's chips as neutral outlines while another column keeps its filled chips                                                                              | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-REGRESSION   | An expenses table truncates long receipts, tones overdue statuses and outlines its categories                                                                                              | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-004          | A `cellStyle` tone colours a value that carries no colour of its own, such as the text a formula spells                                                                                    | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-005          | A truncated attachment column keeps the file icon on its link's line, the row as tall as a row with no file                                                                                | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-006          | On a text column, `badgeForm: outline-dot` draws the value as an outlined chip whose dot takes the matching tone                                                                           | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-007          | A written table aligns a column and styles its body cells through `tableColumns`                                                                                                           | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-008          | `tableColumns` beside a `dataSource` is refused at boot, naming the key                                                                                                                    | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-009          | A `cellStyle` tone colours a plain cell's text and an option chip drawn with `badgeForm`, on a page where nothing else names the tone                                                      | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-010          | With no declared colours, the success, warning and error tones draw three distinct inks, and declaring the error colour moves only the error tone                                          | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-011          | A column naming a `secondaryField` draws that field as a second line under the value (the first row of `US-PAGES-DATA-COMPONENTS-DATA-TABLE-SECONDARY-LINE`)                               | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-012          | `format: short-id` draws the first eight and last four characters, with the whole id in the title                                                                                          | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-013          | A column with a `copyLabel` copies the whole value, not the shortened one                                                                                                                  | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-014          | A `secondaryField` naming no field of the grid's table is refused at boot, naming the field, its column and the table                                                                      | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-015          | A reader who may not read the `secondaryField` sees the value on one line, and a reader who may sees both                                                                                  | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-REGRESSION-2 | A grid colours its error lines and its error chips with nothing else on the page (regression, folded into `APP-TABLE-COLUMN-PRESENTATION-REGRESSION`)                                      | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-016          | A `truncate` column with a `secondaryField` draws the value and its second line on two lines, each cut with an ellipsis at the column's width, the whole value still in the cell's tooltip | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-017          | An attachment whose stored name is its storage key is named after the file, as a bare key is, while a name of its own is kept as it is                                                     | ✅     |
| APP-TABLE-COLUMN-PRESENTATION-018          | A `cellStyle` tone colours a number its column formats with `format`, such as an amount below zero drawn in the error ink under `format: currency`, and leaves the other rows alone        | ✅     |

### A tone colours with nothing else on the page (`-009`, DEC-466)

`-002` and `-004` compare a toned cell against a reference element carrying the tone's utility, and that element is itself what puts the utility in the page's stylesheet, so they cannot see a tone that styles nothing. `-009` reads the theme colour through a probe the test builds in the browser. Pointers: `cellStyleOutsideChip` / `cellClassOf` in `src/presentation/islands/data-table/column-presentation.ts` and the option chip of the single-select cell renderer.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` (`FieldColumnSchema.truncate`, `.badgeForm`, `CellStyleConditionSchema.tone`), `src/domain/models/app/pages/components/shared-schemas.ts` (`ToneSchema`), `src/domain/models/app/pages/components/component-types/data/table/static-rows.ts` (`tableColumns`)
- **Island**: `src/presentation/islands/data-table/formatting.tsx` and `cell-renderers.tsx`
- **Refusal of `tableColumns` beside a binding**: `component-xor-rules.ts`, with the `tableRows` one (DEC-306).

### E2E spec ID → file mapping

| Spec ID range                                                          | Spec file                                                            |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------- |
| APP-TABLE-COLUMN-PRESENTATION-001 .. -018 + -REGRESSION, -REGRESSION-2 | `specs/pages/data-components/data-table/column-presentation.spec.ts` |

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-TYPE-DEFAULTS: Type-default formatting

**As a** developer,
**I want to** have a grid column read by its field type when I name no `format`,
**so that** amounts, percentages, timestamps, addresses and quantities read correctly without a `format:` key on every column.

### Overview

Reference: shadcn/ui Data Table

The grid reads a value the way the page text does, from one type-to-format table both share, so a value prints the same way in a cell, a card and a sentence. Like the cells of shadcn/ui's Data Table, amounts are formatted and right-aligned; the grid extends that to every quantity type and sets quantities, dates and times in tabular figures. A plain `number`, `integer`, `decimal` or `autonumber` keeps its stored digits: a year or a reference grouped as `2,026` would be wrong. An option that declares no colour is shadcn/ui's filled `secondary` badge; `badgeForm: outline` keeps a column's chips outlined. An authored `format` or `align` always wins.

### Configuration

```yaml
type: table
dataSource:
  table: invoices
columns:
  - field: amount # currency: $1,250.50, right-aligned, tabular figures
  - field: discount # percentage at its precision: 12.5%
  - field: contact # email: a mailto: link
  - field: stage # option without a colour: a filled secondary chip
  - field: channel
    badgeForm: outline # outlined chips in this column
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                      | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATATABLE-TYPEDEFAULT-001        | A column that names no `format` reads by its field type: money in its currency, a percentage at its precision, a timestamp as a date, an email and a phone number as links, a plain number as stored                           | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-002        | A quantity column aligns its header and its cells to the right, while a text column keeps the leading edge                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-003        | Quantities, dates and times are set in tabular figures, and text is not                                                                                                                                                        | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-004        | An option that declares no colour is drawn as a filled secondary badge, and `badgeForm: outline` keeps it outlined                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-005        | A column formatted `datetime` or `short-date` is set in the text face with tabular figures, never the fixed face; a `currency` column keeps its fixed face                                                                     | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-006        | A column that names a `format` (`datetime`, `short-date`) prints an absent value as the muted em-dash, never a blank cell; a present value keeps its formatted reading                                                         | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-007        | A `count` column and a SUM rollup read as figures on the right in tabular figures, never as a chip or a linked-record pill; a rollup over a `currency` field prints in that field's currency, a rollup over a number as stored | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-008        | A SUM, AVG, MIN or MAX rollup over a formula with a numeric result type, or over the row `id`, reads as a number on the right in tabular figures; a rollup over a text formula stays text                                      | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-009        | A `datetime` field declaring `timeFormat: 24-hour` and `dateFormat: European` reads `20/11/2026 13:00` in a list template, a text, a record field and a grid cell; a component naming its own `format` keeps it                | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-010        | A `datetime` field declaring a `format` pattern (`d MMMM yyyy, HH:mm`) prints it on those four surfaces, over its `timeFormat` and `dateFormat`                                                                                | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-011        | A `datetime` `format` pattern naming a letter outside the date tokens (`hh`, `A`) is refused when the app starts, naming the field and the letter                                                                              | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-012        | A column copying a choice through a link (a `lookup` of a single-select, a status or a multi-select) reads the option's label in its colour, as the linked record's own column does                                            | ✅     |
| APP-PAGES-DATATABLE-TYPEDEFAULT-REGRESSION | An accountant reads an invoices ledger whose columns name no format                                                                                                                                                            | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                             | Spec file                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------------ |
| APP-PAGES-DATATABLE-TYPEDEFAULT-001 .. -011 + -REGRESSION | `specs/pages/data-components/data-table/type-default-formatting.spec.ts` |

### Implementation References

- **Type table**: `src/domain/models/app/tables/field-type-presentation-service.ts` — the format, alignment and tabular-figures defaults per field type, read by the grid's cell renderers and by the server's page text.
- **Quantity types**: `number`, `integer`, `decimal`, `currency`, `percentage`, `autonumber`, `count`, `duration` align right; those and `date`, `datetime`, `time`, `created-at`, `updated-at`, `deleted-at` use tabular figures.
- **A datetime field's own display options** (`-009` to `-011`): the surfaces that name no format read the field's `timeFormat`, `dateFormat` and `format`: the page text (`record-text-plan-service.ts` and `record-text-service.ts`), the `record-field` renderer and the grid's `DateTimeCell` (`src/presentation/islands/data-table/date-cells.tsx`), as the records API's `?format=display` path (`src/domain/models/app/tables/display-formatter-service.ts`) and the form controls do. `dateFormat` writes the day the way the API path does (`20/11/2026`), `timeFormat` picks the clock, and a `format` pattern goes through the closed token set of `src/domain/kernel/format/date-tokens.ts`, refused at validate when it names a letter outside it.
- **Computed columns** (`-007`): `src/presentation/islands/data-table/cell-renderer-registry.ts`. A `count` reads as stored; a `rollup` reads by its result: a SUM, AVG, MIN or MAX over a `currency` field in the currency the grid's field meta inherits (`withInheritedCurrency`), any other numeric result as stored, an ARRAYUNIQUE list as array chips. A numeric or money rollup aligns right in tabular figures.
- **Formula and `id` sources** (`-008`): `rollupResultKind` (`src/domain/models/app/tables/rollup-currency-service.ts`). A formula source is a number when its `resultType` is one validation admits for SUM and AVG (`NUMERIC_FORMULA_RESULT_TYPES`, `src/domain/models/app/tables/table-field-validation.ts`); `id` is an integer.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-ROW-ACTIONS: Row actions menu

**As a** developer,
**I want to** fold a row's actions into one menu and have every confirmation ask in a dialog,
**so that** a dense grid stays readable and asking a question never makes a row jump.

### Overview

Reference: shadcn/ui Data Table (`DataTableRowActions`), Alert Dialog, Dropdown Menu

shadcn/ui's Data Table puts a row's actions behind one `…` button that opens a dropdown menu; Sovrium names that button for its column and its row (the column label, then "for" and the row's first field value), so each row's trigger is told apart by a screen reader. `rowActions.display: menu` on `table` draws the `type: actions` column that way; `inline`, the default, draws a row of buttons. The display moves the actions, not their meaning: `visibleWhen` still filters each row's list, a `variant: destructive` action is a destructive item, a plain item runs on its row and hands focus back to the trigger, and an `editSelect` action becomes a submenu of radio items whose checked entry is the row's current value — picking one commits it.

The confirmation is the same in both displays: a `confirm` asks in a modal alert dialog over the page, so the row never changes size. It is named by the prompt (or by the object form's `title`, its `message` as the body), its confirm button labelled with the action's label. Cancel closes it without running anything. A type-to-confirm `input` keeps the confirm button disabled until the value matches.

An `inline` grid keeps its in-row select for `editSelect`: the account and console directories read it as a combobox, and the submenu belongs to `menu` display only.

A grid may split its actions over several `type: actions` columns, for instance to show one only to readers holding a capability. In `menu` display they are still one menu per row: each column the reader can see adds its actions to it, in column order, and the grid draws one action column headed Actions in place of the first. A column the reader may not see adds nothing, so a reader who sees one column gets that column's menu alone. `inline` display keeps one column per declaration.

A confirmation's button carries the weight of the action it confirms. It is destructive when the action is: when it declares `variant: destructive`, or when its request is a `DELETE`. Anything else — a pause, a retry, a resend — confirms with the default button, because asking first does not make a reversible action dangerous.

```yaml
type: table
dataSource:
  system: { endpoint: /api/accounts, rowsKey: items, idKey: id }
rowActions:
  display: menu # inline (default) keeps a row of buttons
columns:
  - field: email
  - type: actions
    actions:
      - label: Suspend
        variant: destructive
        confirm: Suspend this account?
        action:
          type: fetch
          url: /api/accounts/suspend
          method: POST
          body: { id: '$record.id' }
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                   | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-ROWMENU-001        | In menu display each row carries one actions button, named for its column and its row, and no inline action buttons, and its menu lists the actions visible on that row in the declared order                                                                                               | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-002        | A destructive action is a destructive menu item, and an action without a variant is a plain one                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-003        | Choosing a plain item runs its action on that row, closes the menu and returns focus to the row's trigger                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-004        | A confirm prompt from the menu asks in a modal alert dialog over the page, where Cancel runs nothing and the confirm button runs the action                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-005        | A confirm object from the menu is a modal alert dialog named by its title, showing its message, whose confirm button waits for the typed value to match                                                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-006        | An `editSelect` action in menu display is a submenu of radio items with the current value checked, and picking one commits it                                                                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-007        | In inline display the actions stay a row of buttons, and a confirm asks in a modal alert dialog without changing the height of the row                                                                                                                                                      | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-008        | A table that declares no `rowActions` draws its actions inline, its `editSelect` keeping the in-row select                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-009        | In menu display every action column the reader can see adds its actions to ONE menu per row, in column order, under one column headed Actions; a column the reader may not see adds nothing                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-010        | A confirm asked from a row action uses the destructive button only for a destructive action — one that declares `variant: destructive` or sends a `DELETE` — and the default button otherwise                                                                                               | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-011        | A row action's `fetch` body fills `$record.<field>` and `$param.<name>` at every depth — inside a nested object such as the records API's `fields` envelope and inside a list — as it fills its top-level values                                                                            | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-013        | A row action whose `confirm` declares `irreversible` fills its confirm button in solid destructive, from a row menu and from an inline button alike, while a destructive action that can be undone keeps the tinted button                                                                  | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-014        | A row action whose `fetch` address takes a value from its row (`$record.<field>`) requests the address its author wrote, the value in its place as one path segment; a value that cannot be one segment, such as one written with a slash, sends nothing and the action shows its `onError` | ✅     |
| APP-PAGES-DATATABLE-ROWMENU-REGRESSION | An operator manages accounts from the actions menu of each row, confirming in a dialog that never moves the row                                                                                                                                                                             | ✅     |

**A row action fills its body at every depth (`-011`).** Every string the body holds, at any depth, is filled from the clicked row — the records API's canonical `{ fields: { … } }` envelope is a nested object — with the same rules as a top-level value: the escape, the `|` fallback chain, and a value that is exactly one reference to a list field sending the list. Pointer: `substituteRecordInBody` in `src/presentation/islands/runtime/fetch-action-substitution.ts`.

### E2E spec ID → file mapping

| Spec ID range                                         | Spec file                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------------- |
| APP-PAGES-DATATABLE-ROWMENU-001 .. -012 + -REGRESSION | `specs/pages/data-components/data-table/row-actions-menu.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` → `DataTableRowActionsSchema`, the `rowActions` key of `table` (`display: inline | menu`, default `inline`).
- **Neighbours**: `APP-PAGES-DATATABLE-114` … `-116` (in the Conditional action visibility story) pin the menu's `visibleWhen` half on a records-API grid; these criteria pin the anatomy, the dialog and the submenu on a read-endpoint grid.
- **In inline display**: the in-row native select of `editSelect`, which `specs/pages/data-components/data-table/inline-select-edit-action.spec.ts`, `specs/pages/account/account-actions.spec.ts` and `specs/admin/dashboard/data-users.spec.ts` read as a combobox.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-FACETED-FILTER: Faceted filter

**As a** developer,
**I want to** offer a grid's option fields as one-click multiple-choice facets above it,
**so that** a reader narrows a pipeline to "Won or Negotiation" without building a filter rule.

### Overview

Reference: shadcn/ui Data Table (`DataTableFacetedFilter`)

shadcn/ui's Data Table gives each faceted column a control listing the column's values: checking values keeps the rows holding any of them. In Sovrium the facet is a page control: a `select` with `multiple: true` publishing its picks on the channel the grid subscribes to, `publishes: { bindTo, field, operator: in }`. The library block `block/data-table-toolbar` places one beside the search box.

A facet's picks are one "is any of" condition on its field, which the records API answers as `in`. Facets narrow together (a row must match each facet that has a pick) and narrow the result of the search box and of a filter bar on the same channel. The narrowing is done by the server, so matches beyond the loaded rows are found and counted. Like every control on the channel, the picks are transient: they last until the reader leaves the page and are stored nowhere.

Which options a facet offers is the select's own concern: written out with `options`, or `optionsFrom: { table, field }` to offer a choice field's declared options in declared order — see the form controls story.

```yaml
components:
  - type: search-input
    placeholder: Search deals
    publishes: { bindTo: deals, param: q }
  - type: select
    multiple: true
    props: { label: Stage }
    optionsFrom: { table: deals, field: stage }
    publishes: { bindTo: deals, field: stage, operator: in }
  - type: table
    dataSource: { table: deals, bindTo: deals, sharedFilter: {} }
    columns:
      - field: name
        label: Deal
      - field: stage
        label: Stage
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                 | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-FACET-002        | Picking options in a facet keeps only the rows holding any of them, and removing the last pick restores every row                                                                         | ✅     |
| APP-PAGES-DATATABLE-FACET-003        | Two facets narrow together, a row having to hold a picked value of each, and a facet narrows the rows the search box already narrowed                                                     | ✅     |
| APP-PAGES-DATATABLE-FACET-004        | Emptying one facet restores its rows while another facet keeps its picks, and a reload starts with nothing picked                                                                         | ✅     |
| APP-PAGES-DATATABLE-FACET-005        | On a grid that loads page by page the facet narrows on the server, so matches beyond the loaded pages are shown from the first one and Load more appears only while matches remain        | ✅     |
| APP-PAGES-DATATABLE-FACET-007        | On a grid with numbered pages the facet narrows the whole table, not the page in hand: matches on later pages are shown from page 1, and the row summary and page count count the matches | ✅     |
| APP-PAGES-DATATABLE-FACET-REGRESSION | A sales lead narrows the pipeline by stage and health from the facets above the grid, across pages, and clears it                                                                         | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                       | Spec file                                                       |
| --------------------------------------------------- | --------------------------------------------------------------- |
| APP-PAGES-DATATABLE-FACET-002 .. -007 + -REGRESSION | `specs/pages/data-components/data-table/faceted-filter.spec.ts` |

### Implementation References

- **Control**: a `select` with `multiple: true` and a leaf publisher — `src/domain/models/app/pages/components/data-source-publishers.ts` (`SharedFilterLeafPublisherSchema`, operator `in`).
- **Subscription**: the grid's `dataSource.bindTo` + `sharedFilter`; every leaf on the channel is ANDed into the records request's `filter` tree.
- **Not offered**: counts per option, `multi-select` and `checkbox` facets (a `multi-select` value is a list, and "is any of" compares the whole value).

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-COMPOSED-TOOLBAR: Composed toolbar

**As a** developer,
**I want to** compose a grid's controls on the page — a search box, a facet, a filter bar, Export, New and Import — instead of switching on the grid's own toolbar,
**so that** the same controls narrow every data component on the page, not one grid, and each is a component I can place, label and reuse.

### Overview

A page connects a control to the data it narrows through a channel: a control `publishes` on it, and every data component whose `dataSource.bindTo` names the channel, beside `sharedFilter: {}`, merges what it publishes. So a grid's controls are components of the page, not of the grid.

`toolbar` on a grid and `search` on a data component are refused at load, naming their replacement: the library block `block/data-table-toolbar` for `toolbar`, and a publishing `search-input` for `search`. `toolbar.refresh` needs no replacement: a grid follows its table.

What the composed page uses:

- **Search**: a `search-input` with `publishes: { bindTo: <channel>, param: q }`.
- **Facets**: a `select` with `multiple: true` and `publishes: { bindTo, field, operator: in }`, or a `toggle-group`.
- **Filter builder**: a `filter-bar` on the channel, `fieldsFrom: { table }` to offer the table's fields.
- **Export**: a `button` with a `fetch` action in `download` mode to the table's export route.
- **New record**: a `button` opening a form sheet (`openSheet`) or creating through `crud`.
- **Import**: a `button` with the action `{ action: openImport, table }`, which opens the grid's CSV import dialog for that table, drawn only for a reader the table lets create records.
- **Sort** stays on the column headers; **pagination**, the **selection bar** and **bulk actions** stay inside the grid.

```yaml
components:
  - type: search-input
    placeholder: Search deals
    publishes: { bindTo: deals, param: q }
  - type: select
    multiple: true
    props: { id: stage-facet, label: Stage }
    options: [{ value: lead, label: Lead }, { value: won, label: Won }]
    publishes: { bindTo: deals, field: stage, operator: in }
  - type: filter-bar
    publishes: { bindTo: deals }
    fieldsFrom: { table: deals }
  - type: button
    content: Export CSV
    action: { type: fetch, mode: download, url: /api/tables/deals/export?format=csv }
  - type: button
    content: Import
    action: { action: openImport, table: deals }
  - type: table
    dataSource: { table: deals, bindTo: deals, sharedFilter: {} }
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                  | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-COMPOSED-001        | A grid declaring `toolbar` is refused at load, naming the library block that replaces it                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-COMPOSED-002        | A search box declared inside a grid or a board is refused at load, naming the publishing search box that replaces it                                                                                       | ✅     |
| APP-PAGES-DATATABLE-COMPOSED-003        | A search box, a facet and a filter bar above a grid narrow it together, as its toolbar did                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-COMPOSED-004        | An Export CSV button beside the grid downloads the table as CSV                                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-COMPOSED-005        | An `openImport` button opens the import dialog for its table, and the imported rows appear in the grid                                                                                                     | ✅     |
| APP-PAGES-DATATABLE-COMPOSED-006        | An `openImport` button is drawn only for a reader the table lets create records                                                                                                                            | ✅     |
| APP-PAGES-DATATABLE-COMPOSED-007        | An `openImport` naming a table the app does not declare is refused at boot, naming the table                                                                                                               | ✅     |
| APP-PAGES-DATATABLE-COMPOSED-008        | A grid on a channel its composed controls publish on reads its records once per page load: the controls publishing their initial, empty state on hydration do not send a second, identical records request | ✅     |
| APP-PAGES-DATATABLE-COMPOSED-REGRESSION | A sales lead works her pipeline from controls composed above the grid (narrowing, exporting and importing) while the old toolbar keys are refused                                                          | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                          | Spec file                                                         |
| ------------------------------------------------------ | ----------------------------------------------------------------- |
| APP-PAGES-DATATABLE-COMPOSED-001 .. -008 + -REGRESSION | `specs/pages/data-components/data-table/composed-toolbar.spec.ts` |

### Implementation Notes

- **Located by test id.** The composed Import is found by its own `data-testid`.
- **The narrowing reads rows**, seeded so the search, the facet and the bar each keep a different set and only their conjunction keeps one deal.

### Implementation References

- **Refusals**: `src/domain/models/app/pages/components/component-types/data/table/removed-keys.ts` (`toolbar` and `search` on a `table`) and `src/domain/models/app/pages/components/component-types/modules/removed-keys.ts` (`search` on every other data component)
- **Action**: `src/domain/models/app/pages/components/action-client.ts` → `OpenImportActionSchema`
- **Channel**: `src/domain/models/app/pages/components/data-source-publishers.ts`
- **Import dialog, reused**: `src/presentation/islands/data-table/import-csv-dialog/`
- **Block**: the library block `block/data-table-toolbar` — specified in the library blocks story

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-WRITE-LIMIT: Write rate limit

**As a** developer,
**I want to** have a grid's deletes spend as little of the reader's write budget as her intent needs, and to say so in words when it is spent,
**so that** a reader clearing many records never sees the page break.

### Overview

Every record write a reader makes draws on one budget per window (`API-TABLES-RATE-010`), so a grid owes the reader two things.

- **A selection is one write.** Deleting the selected rows sends one request to the bulk endpoint, whatever the number of rows (`-001`).
- **A row delete removes the row and re-reads the list once, later.** Deleting rows one after another removes each row from the grid at once and re-reads the records once, after the deletes stop, rather than after each one. `-005` keeps an editor's burst of twenty confirmed deletes free of any refusal, with at most three re-reads.
- **A refusal is told, and nothing is lost.** When a bulk delete or a row's delete is refused for rate limit, the grid shows a toast saying the requests were too many and in how many seconds to retry — the seconds read from the refusal's `Retry-After`, the words in the page's language (English and French shipped). The rows stay, the selection and the buttons keep working, and nothing prints the records API's raw answer.

The built-in toast is shown whatever the author configured; an author's own `onError.toast` still shows for every other refusal. The same toast is used by every page write a reader starts — a delete button (`APP-PAGES-CRUD-090`), a dialog's confirmed delete (`APP-PAGES-ALERT-DIALOG-CONFIRM-TEXT-004`) — so a reader learns one message (DEC-588).

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                   | Status |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATATABLE-WRITE-LIMIT-001                | Deleting five selected rows sends one write request and removes all five                                                                                                                                    | ✅     |
| APP-PAGES-DATATABLE-WRITE-LIMIT-002                | A bulk delete refused because the writes were too many shows a toast saying how many seconds to wait, keeps every row, and leaves the grid usable                                                           | ✅     |
| APP-PAGES-DATATABLE-WRITE-LIMIT-003                | A row delete refused because the writes were too many shows the same toast and keeps the row                                                                                                                | ✅     |
| APP-PAGES-DATATABLE-WRITE-LIMIT-004                | On a French page, that toast is in French                                                                                                                                                                   | ✅     |
| APP-PAGES-DATATABLE-WRITE-LIMIT-005                | An editor deleting twenty rows one after another through their confirmed row action is never refused, sees each row leave, and the grid re-reads its records a handful of times rather than once per delete | ✅     |
| APP-PAGES-DATATABLE-WRITE-LIMIT-REGRESSION         | A florist clears five orders in one request                                                                                                                                                                 | ✅     |
| APP-PAGES-DATATABLE-WRITE-LIMIT-PENDING-REGRESSION | A florist past her write budget is told to wait, in her language, and loses no order, and an editor clears twenty posts one by one without a refusal (002–005; folds in when green)                         | [ ]    |

### E2E spec ID → file mapping

| Spec ID range                                                                   | Spec file                                                         |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| APP-PAGES-DATATABLE-WRITE-LIMIT-001 .. -005 + -REGRESSION + -PENDING-REGRESSION | `specs/pages/data-components/data-table/write-rate-limit.spec.ts` |

### Implementation References

- **Bulk bar**: `src/presentation/islands/data-table/island/bulk-action-execute.ts` (one request to `/records/bulk-delete`).
- **Row actions**: `src/presentation/islands/data-table/row-actions/row-action-handler.ts`.
- **Toast**: `src/presentation/islands/runtime/toast.ts` (`renderToast`); the words come from the page's built-in strings, as the read-failure message of `src/presentation/islands/runtime/read-failure.tsx` does.
- **Budget**: `src/presentation/api/auth/auth-route-utils.ts` (the records limiter) — see `docs/user-stories/as-developer/tables/rate-limiting.md`.
