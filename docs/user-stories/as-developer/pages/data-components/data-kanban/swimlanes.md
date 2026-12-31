# Data Kanban — Swimlanes (the board's second grouping axis)

> **Feature Area**: Pages - Kanban Board Component (second grouping axis)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts` (`KanbanSwimlanesSchema`) + `src/domain/models/app/pages/components/component-field-references.ts`
> **E2E Specs**: `specs/pages/data-components/data-kanban/swimlanes.spec.ts`

---

## Overview

A `kanban` board has a first grouping axis: `kanbanGroupBy.field` turns a field's values into
columns, and every card is placed by that one value. A board grouped by `status` answers "what stage
is this in?" and nothing else.

Swimlanes add the second axis. `swimlanes.field` turns a second field's values into
horizontal lanes crossing the columns, so the board becomes a grid and each card sits
at the **intersection** of its two field values. A task board grouped by `status`
across and `team` down answers both "what stage is this in?" and "whose is it?" in one
read — and, crucially, answers the question a single-axis board cannot: _which team is
the bottleneck in which stage?_

### Competitive context

Every mature board product has a second axis:

| Product  | What the second axis is called | How it is defined                                    |
| -------- | ------------------------------ | ---------------------------------------------------- |
| Jira     | **Swimlanes**                  | A field (assignee, epic, story) — **or a JQL query** |
| Notion   | **Sub-group**                  | A second database property                           |
| Trello   | **Swimlanes** (Plus / add-ons) | A list-adjacent grouping                             |
| Airtable | **Stacking** + grouping        | A single-select property                             |
| Linear   | **Rows** / grouping            | A second issue property                              |
| Monday   | **Divide by**                  | Board Groups, Status, or Connect Board only          |
| ClickUp  | **Subgroups** (ex-"Swimlanes") | Any field; the two axes are swappable                |
| Height   | **Subsections**                | Any attribute, custom included                       |

Two findings drove decisions here.

**A lane is writable only when it is a field.** Across the eight, drop semantics split
three ways: _documented-writable_ where the lane is a plain field (Jira group-by,
Notion, Linear, Trello, GitLab), _documented read-only_ where it is derived (Jira's JQL
swimlanes, and computed/formula-field lanes in Notion, Monday and Airtable), and
_undocumented_ in three products — Monday, ClickUp and Height all document the column
drag and then **go silent on the row drag**. Sovrium refuses the query-defined lane for
exactly the reason the read-only tier exists: a JQL-style lane is an expression language
inside a page config, answering a question `dataSource.filter` already answers, and
nothing can write a card _into_ a query. Keeping a lane a field value is what makes the
drop in `APP-PAGES-KANBAN-SWIMLANE-006` possible at all. GitLab is the one product that
documents a diagonal drag writing both axes — which is `-007`.

**Collapse state.** Persistence models span the whole range — per-user client-side, personal over a
shared default, shared save-or-discard. Sovrium's `collapsed` is deliberately narrower: it is a
**config-declared starting state**, not viewer state. Per-viewer persistence is runtime state,
belongs to whatever saves a view, and is not smuggled into a page config here.

**Alignment with the vision**: the whole feature is one config key. No custom code, no plugin, no
editor — an author adds `swimlanes: { field: team }` to a board that already works and gets a grid.

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SWIMLANES: Group a board's cards into swimlanes

**As a** developer,
**I want to** declare a second grouping field on a `kanban` board,
**so that** cards are placed by two field values at once — a grid of lanes crossing
the columns — and a reader can see both dimensions of the work in one board.

### Configuration

```yaml
tables:
  - name: tasks
    fields:
      - name: title
        type: single-line-text
      - name: status
        type: single-select
        options: [Todo, Doing, Done]
      - name: team
        type: single-select
        options: [Platform, Growth, Support]
pages:
  - id: '1'
    name: board
    path: /board
    components:
      - type: kanban
        dataSource:
          table: tasks
        kanbanGroupBy:
          field: status # → columns, across
        swimlanes:
          field: team # → lanes, down
          showEmpty: false # drop a declared lane option holding no records
          collapsed: [Support] # this lane opens closed
        emptyColumnMessage: No tasks here
        drag:
          enabled: true
        card:
          children:
            - type: single-line-text
              element: h4
              content: '$record.title'
```

### Design decisions

**The shape mirrors the board's own first axis.** The model is `KanbanGroupBySchema`, one file up: a
`Struct` rather than a bare string, because an axis accumulates options.

**The lane axis inherits the column axis's semantics wholesale.** Lane order is the
lane field's declared option order; a lane value present in the data but not declared
on the field is appended rather than dropped; records whose lane field is null or
empty collect in one `Uncategorized` lane. All three are exactly what `groupRecords` does for columns. An author who has learned how columns behave has learned how
lanes behave, and there is no second rule to document.

**There is deliberately no `sort` key.** Lane order follows the field's option order,
which is the rule the column axis already runs, and `kanbanGroupBy` exposes no `sort`
of its own. Giving the second axis an ordering vocabulary the first lacks would make
one concept configurable in one direction and fixed in the other.

**There is no `collapsible` boolean.** Collapsing is always available: every lane
header carries its disclosure control. `collapsed` therefore names a _starting state_,
not a capability. A `collapsible: false` next to a non-empty `collapsed` list would
declare a lane that can never be opened, and a shape with no valid reading is better
made inexpressible than refused by a `Schema.check` — which, on a `Struct` carrying an
`identifier`, silently deletes that identifier.

**Drag writes the lane field, symmetrically with the column field.** A lane is a field value you set
by moving a card, exactly as a column is. A drop that changes only the lane writes only the lane
field; a diagonal drop that crosses both axes writes **both fields in one PATCH**
(`APP-PAGES-KANBAN-SWIMLANE-007`). A drop is one request to the board's own table, whatever axes it
crosses.

**Interaction with `colorField`.** The two are orthogonal and neither moves. `card.colorField` fills
the CARD from its own field's option colours. Where the lane field itself is a coloured `status`,
its option colour surfaces as a **lane-header accent**, mirroring the column-header accent
(`[data-column-accent]`) that `colored-select-group-by.md` specified. An author who points both at
the same field gets a lane header and its cards sharing one hue, which is coherent rather than
conflicting. The top-level `colorField` on `kanban` is accepted, then ignored.

**Every drag owes a keyboard alternative.** WCAG 2.2 SC 2.5.7 (Dragging Movements) requires a
single-pointer or keyboard alternative for any drag, and names a kanban board as its worked example.
The board registers a dnd-kit `KeyboardSensor` (`use-kanban-sensors.ts`), and a keyboard move
reaches the columns and the lanes alike: `APP-PAGES-KANBAN-SWIMLANE-010` pins the vertical keyboard
move as its own criterion.

**A typo'd lane field is refused, not silently drawn.** `swimlanes.field` names a table field in
precisely the grammar `kanbanGroupBy.field` uses, so it is registered in
`COMPONENT_FIELD_REFERENCE_PATHS`. A misspelled lane field is refused rather than grouping by a
field that does not exist — one lane per record.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                               | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KANBAN-SWIMLANE-001        | `swimlanes.field` draws one lane per declared option of the lane field, in the field's own option order | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-002        | A card is placed by BOTH axes, its column value and its lane value, and appears in that cell only       | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-003        | Every lane draws the full column set, so columns line up across lanes even where a cell is empty        | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-004        | Records whose lane field is null or empty collect in one `Uncategorized` lane                           | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-005        | `showEmpty: false` drops a declared lane option that holds no records (default keeps it)                | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-006        | Dragging a card into another lane writes the lane field and leaves the column field unchanged           | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-007        | A drop crossing both axes writes both fields                                                            | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-008        | Each lane header is a heading with a keyboard-reachable disclosure control reporting `aria-expanded`    | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-009        | A lane named in `collapsed` opens closed and can still be expanded by the reader                        | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-010        | A card can be moved into another lane by keyboard alone (WCAG 2.2 SC 2.5.7)                             | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-011        | A board declaring no `swimlanes` renders the flat column list unchanged (control)                       | ✅     |
| APP-PAGES-KANBAN-SWIMLANE-REGRESSION | A two-axis board renders its grid, places cards by both fields, and writes both on a drop               | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/schema.ts`
  (`KanbanSwimlanesSchema`), exposed as the optional `swimlanes` key on `kanbanFields`
  (`.../data/kanban/index.ts`).
- **Field-reference check**: `swimlanes.field` in `COMPONENT_FIELD_REFERENCE_PATHS.kanban`, so a
  lane field naming nothing is refused by `sovrium validate` and at boot.
- **Server-side lane options**: `resolveKanbanColumnOptions` / `resolveKanbanColumnColors`
  (`src/presentation/render/props/resolve-option-colors.ts`) have lane-axis siblings, resolving the
  lane field's declared options and their colours from `app.tables`, and reaching the island as
  `laneOptions` / `laneColors` alongside `columnOptions` / `columnColors`
  (`type-specific-props-builder.ts`).
- **Grouping**: `groupRecords` (`src/presentation/islands/kanban/group-records.ts`) runs the same
  option-order / undeclared-appended / `Uncategorized` rules once per axis.
- **Render**: `KanbanBoard` (`kanban-board.tsx`) renders a lane stack, each lane wrapping the
  `KanbanColumn` list.
- **Drag**: `buildKanbanDragHandler` (`build-drag-handler.ts`) and `kanbanCollisionDetection`
  (`collision-detection.ts`) resolve a drop to a `(lane, column)` **cell** rather than a column.
  `persistKanbanDrop` (`persist-drop.ts`) sends whichever of the two fields changed, both if both
  did.
- **Keyboard**: `use-kanban-sensors.ts` — the `KeyboardSensor`'s coordinate getter reaches the cell
  in the lane above or below.

### DOM contract (defined by the specs)

The lane axis mirrors the column axis, so its selectors mirror `data-column`:

| Selector                                | Meaning                                       |
| --------------------------------------- | --------------------------------------------- |
| `[data-swimlane="<value>"]`             | One element per lane, keyed by the lane value |
| `[data-swimlane="X"] [data-column="Y"]` | The cell at the intersection                  |
| A heading resolvable by `role: heading` | The lane's label                              |
| A `button` carrying `aria-expanded`     | The lane's disclosure control                 |

### What this story does NOT cover

- **Lane ordering** (`sort` on both axes) and a **query-defined lane** are refused above.

---

## Coverage Summary

| User Story                                     | Title                                | Spec Count | Status |
| ---------------------------------------------- | ------------------------------------ | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SWIMLANES | Group a board's cards into swimlanes | 11         | ✅     |
| **Total**                                      |                                      | **11**     |        |
