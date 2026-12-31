# Table Tick Strip Column

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts`
> **E2E Specs**: none yet (planned)
> **Status**: `[ ]` Not Started — planned, no schema change and no spec yet.

---

## Context

**The need.** An uptime list shows each monitor's last 30 checks as a strip: green ticks for passes, red for failures, read at a glance down the list. Without it, an app can only draw a text column holding one glyph per check (▮ passed, ▯ failed) in a tight monospace class. Every tick is the same colour, so a failure is a hollow bar rather than a red one, and a screen reader hears thirty box characters.

**What exists.**

- A `json` column repeats on a page bound to one record, so the monitor's own page can draw its checks with a `container` `repeat`, one copy per check. That closes the detail page; it does not reach a grid.
- A `repeat` is refused inside a component that reads rows of its own (a row template), because there `$record.` is the row (`pages-routing.docs.md`). A `table` has no row template at all: a cell is the grid's own rendering of one field.
- A field column renders one value through `format`, `valueLabels`, `cellStyle` (class or `tone` per condition) and `badgeForm` (`table/columns.ts`). None of them draws an array.
- A KPI's `sparkline` draws a series over time from an aggregate read (`kpi/sparkline.ts`); it is a tile, not a cell, and it plots numbers rather than states.

**The irreducible gap.** A cell format that draws an array of states as a row of ticks, each tick coloured by its own value. The colouring vocabulary already exists: `cellStyle` rules with a `tone`, evaluated per element instead of per cell.

**Rejected alternatives.** A `uptime-bar` component (a monitoring-only primitive); allowing `repeat` inside row templates and adding row templates to `table` (two large changes for one cell); an SVG sparkline per row (it plots a quantity, and a failure is a state).

**Decision.** One more `format` literal, `ticks`, valid on a `json` field holding an array of scalars. Each element is one tick; the column's `cellStyle` rules are evaluated against each element to pick its tone; `valueLabels` names each state for the accessible label, which summarises the strip ("28 up, 2 down") rather than reading every tick.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-TICK-STRIP: A grid cell draws a list of states as coloured ticks

**As a** developer listing things that are checked again and again — monitors, scheduled jobs, deliveries,
**I want to** show each row's recent results as a strip of ticks coloured by result,
**so that** a reader scanning the list sees which row is failing, and how often, without opening each one.

### Proposed configuration

```text
# Proposed shape — not valid configuration until this story ships.
columns:
  - field: recent_checks
    label: Last 30 checks
    format: ticks
    valueLabels: { up: Up, down: Down }
    cellStyle:
      - { when: { eq: up }, tone: success }
      - { when: { eq: down }, tone: error }
```

### Acceptance Criteria

| Spec ID   | Criterion                                                                           | Status |
| --------- | ----------------------------------------------------------------------------------- | ------ |
| _planned_ | A `ticks` column over a json array draws one tick per element, in the array's order | [ ]    |
| _planned_ | Each tick takes the tone of the first `cellStyle` rule its own element satisfies    | [ ]    |
| _planned_ | The cell's accessible name counts the elements per state, using `valueLabels`       | [ ]    |
| _planned_ | An empty or missing array draws no tick and an empty cell                           | [ ]    |
| _planned_ | `ticks` on a field that is not a json field is refused at boot, naming the column   | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` (`ColumnFormatSchema`, `cellStyle`, `valueLabels`)
- **Why a repeat cannot reach a cell**: `src/domain/models/app/pages/pages-routing.docs.md` (a `repeat` inside a row template is refused)
- **The detail-page half, already possible**: `src/presentation/render/resolve/record-repeat-expansion.ts`
