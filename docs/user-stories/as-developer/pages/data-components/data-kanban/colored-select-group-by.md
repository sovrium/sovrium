# Data Kanban — Colored Single-Select / Status Group-By

> **Feature Area**: Pages - Kanban Board Component (group-by a colored select/status field)
> **Schema**: `src/presentation/render/props/type-specific-props-builder.ts` (`resolveKanbanColumnOptions`) + `src/presentation/islands/kanban/group-records.ts`
> **E2E Specs**: `specs/pages/data-components/data-kanban/colored-select-group-by.spec.ts`

---

## Overview

A `kanban` board groups records into columns by a select/status field (`kanbanGroupBy.field`). Sovrium has two shapes of select options:

- **`single-select` / `multi-select`** — options are plain strings: `['Todo', 'Doing', 'Done']`.
- **`status`** (a _colored_ single-select) — options are objects: `[{ value: 'Draft', color: '#94A3B8' }, { value: 'Open', color: '#10B981' }, …]`.

`resolveKanbanColumnOptions` normalizes each option to its string `value`, so `columnOptions` is always `readonly string[]` whether the group-by field is a plain select or a colored status field. Records bucket into the right column by that value. When the group-by field carries colors (or the card declares `colorField`), the column header surfaces that color as an accent (a swatch / left border).

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLORED-SELECT-GROUP-BY: Group a board by a colored single-select / status field

**As a** developer,
**I want to** group a `kanban` board by a colored single-select (`status`) field,
**so that** my project boards, content pipelines, and asset boards render one column per status option — with the status label as the column header — with its records under it.

### Configuration

```yaml
tables:
  - name: tasks
    fields:
      - name: title
        type: single-line-text
      - name: stage
        type: status # colored single-select — options are { value, color } objects
        options:
          - value: Backlog
            color: '#94A3B8'
          - value: In progress
            color: '#3B82F6'
          - value: Done
            color: '#10B981'
pages:
  - id: '1'
    name: board
    path: /board
    components:
      - type: kanban
        dataSource:
          table: tasks
        kanbanGroupBy:
          field: stage # a status field — colored options
        colorField: stage # surface the option color as a column accent
        card:
          children:
            - type: single-line-text
              element: h3
              content: '$record.title'
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                 | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KANBAN-COLOR-001          | A board grouped by a colored `status` field renders one column per option with the option **value as the header text** (no crash, no `[object Object]`)   | ✅     |
| APP-PAGES-KANBAN-COLOR-002          | A record whose status is `In progress` buckets under the `In progress` column (colored-option value matches the stored string value)                      | ✅     |
| APP-PAGES-KANBAN-COLOR-003          | Grouping by a colored status field logs **no** "Objects are not valid as a React child" console error (the render-crash guard)                            | ✅     |
| APP-PAGES-KANBAN-COLOR-004          | A column whose status option declares a color surfaces that color as a header accent (swatch / border), not as visible text                               | ✅     |
| APP-PAGES-KANBAN-COLOR-005          | Grouping by a **plain** `single-select` (uncolored) still renders string column headers unchanged (no regression)                                         | ✅     |
| APP-PAGES-KANBAN-COLOR-REGRESSION   | A colored-status board renders every option column with correct label + accent, buckets records correctly, and never crashes (full workflow)              | ✅     |
| APP-PAGES-KANBAN-COLOR-006          | A board grouped by a `status` whose options carry a `label` heads each column with the label, never the stored value; the column stays keyed by the value | ✅     |
| APP-PAGES-KANBAN-COLOR-007          | A board grouped by a `single-select` whose options carry a `label` heads each column with the label                                                       | ✅     |
| APP-PAGES-KANBAN-COLOR-REGRESSION-2 | A team whose app is configured in English and read in French reads its board by status and by priority in French                                          | [ ]    |

### Column headers read the option label (`-006`, `-007`)

An option may carry a `label` beside its stored `value`, and tables, badges and chips read the label. So does a board's column header, translated when it is a `$t:` key, and the column keeps the value as its key (`data-column`), because that is what a record stores and what a drop writes.

### Implementation References

- **Column options**: `src/presentation/render/props/type-specific-props-builder.ts` — `resolveKanbanColumnOptions` maps each option to its string `value`.
- **Grouping**: `src/presentation/islands/kanban/group-records.ts` / `kanban-column.tsx`
- **Color accent (AC-004)**: the group-by field's per-option color map is passed to the board so `KanbanColumn` renders a color swatch/border for the column whose value carries a color. The color lives on the `status` field options.

---

## Coverage Summary

| User Story                                                   | Title                                                   | Spec Count | Status |
| ------------------------------------------------------------ | ------------------------------------------------------- | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-DATA-KANBAN-COLORED-SELECT-GROUP-BY | Group a board by a colored single-select / status field | 7          | ✅     |
| **Total**                                                    |                                                         | **7**      |        |
