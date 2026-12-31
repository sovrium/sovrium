# Table Column Secondary Line

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts`
> **E2E Specs**: none yet (planned)
> **Status**: `[ ]` Not Started — planned, no schema change and no spec yet.

---

## Context

**The need.** An error-monitoring list shows an issue's title and, beneath it in a muted monospace line, where it was raised: one cell, two lines, so the row stays narrow and the eye reads title then place. Two columns side by side push the counts and dates off a laptop screen.

**What exists.**

- `phoneLayout: 'rows'` draws each row as a two-line item — the first column as its title, the next two beneath — but only below the `sm` breakpoint; wider screens always draw the grid (`table/schema.ts`, story `phone-rows.md`).
- A field column renders one field. `displayField` swaps the related key for one related field; `valueLabels`, `format` and `cellStyle` change how that one value reads (`table/columns.ts`). None adds a second value.
- A `list` item has a primary and a secondary text (`list/list-display.ts`), but a list is not a grid: no columns, no column sort, no selection, no bulk actions, which the Issues list uses.
- A `table` has no row template, by design: its cells are the grid's own, so sort, filter and export read fields.

**The irreducible gap.** A field column that draws a second field under its own, on every screen width. It is render-only: the column still sorts, filters, edits and exports by its own field.

**Rejected alternatives.**

- A cell template (`content: "$record.title<br>$record.culprit"`): it reopens markup-in-cells, and sort and export would have nothing to read.
- Widening `phoneLayout: 'rows'` to all widths: it changes the whole grid into items, and the Issues list still needs its numeric columns aligned.

**Decision.** One optional key on the field column, `secondaryField`, naming a field of the same table (or, for a relationship column, read through the same rule as `displayField`). The secondary value obeys the field-read audience of its own field: a reader who may not read it gets the single line.

---

## US-PAGES-DATA-COMPONENTS-DATA-TABLE-SECONDARY-LINE: A grid cell can show a second field beneath its own

**As a** developer whose rows are identified by two facts read together — a title and where it happened, a name and an e-mail,
**I want to** draw a second field in a muted line under a column's own value,
**so that** the row stays narrow enough to keep the figures beside it on screen.

### Proposed configuration

```text
# Proposed shape — not valid configuration until this story ships.
columns:
  - field: title
    label: Issue
    secondaryField: culprit
    truncate: true
```

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                    | Status |
| --------- | ------------------------------------------------------------------------------------------------------------ | ------ |
| _planned_ | A column with a secondary field draws that field's value on a second line of the same cell, on a wide screen | [ ]    |
| _planned_ | Sorting, filtering and exporting the column use its own field, never the secondary one                       | [ ]    |
| _planned_ | An empty secondary value draws no second line                                                                | [ ]    |
| _planned_ | A reader who may not read the secondary field sees the single line, and its value is not in the HTML         | [ ]    |
| _planned_ | A secondary field naming no field of the table is refused at boot, naming the column                         | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` (the field column, beside `displayField` and `valueLabels`)
- **Boot rule to mirror**: `src/domain/models/app/pages/components/component-types/data/table/column-display-field-validation.ts`
- **Phone rows, the nearest existing two-line rendering**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` (`phoneLayout`)
