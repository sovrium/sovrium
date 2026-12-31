# Design System — `filter-bar` choices read from a table, and a link filtered by name

> **Feature Area**: Design System — the UI kit's cross-component filter control
> **Schema**: `src/domain/models/app/pages/components/component-types/data/filter-bar.ts`
> **E2E Specs**: `specs/design-system/component-types/data/filter-bar-options-source.spec.ts`

---

## Context

A list with an "App" column is narrowed by a `select` field of a `filter-bar`. Its choices are either a literal `options` list or, with `optionsSource`, the rows of a table: `{ table, displayField, valueField?, filter?, sort?, limit? }`, the shape a page `select`, a hosted form's choice field and a grid's inline select edit read. The same server pass turns it into literal options before render, capped at 1000, through the caller's own read gate (`readRowsForCaller`): a reader is offered only the rows she may read, and the table name and its filters never reach the browser.

`options` and `optionsSource` are mutually exclusive (declaring both is refused at boot, naming the field), and `optionsSource` is inert under the other kinds. The choices are the rows of the table, never the distinct values of the subscribers' column, and there is no search-as-you-type.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-FILTER-BAR-OPTIONS-SOURCE: A filter bar offers the rows of a table as choices

**As a** developer whose readers filter a list by a related record — an app, a customer, a project —
**I want to** declare that a `select` field of the filter bar takes its choices from a table, and let a reader type a related record's name into a text field,
**so that** the picker names the records that exist today, and only those the reader may read, without my rewriting the config each time one is added — and a name typed by the reader finds the records linked to it.

### Configuration

```yaml
- type: filter-bar
  publishes: { bindTo: requests-filter }
  fields:
    - name: project
      label: Project
      kind: select
      optionsSource:
        table: projects
        displayField: name
        filter: [{ field: stage, operator: eq, value: active }]
        sort: [{ field: name, direction: asc }]
    - name: project
      label: Project name
      kind: text
```

The first field offers one choice per active project, by name, and compares the project's id. The second lets a reader type part of a project's name: a text condition on a link is read against the linked record's display field (`-020`). The condition is compiled against that field behind the linked table's own read gate, so a reader who may not read the display field matches nothing.

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                         | Status |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-016          | A `select` field with `optionsSource` offers one choice per row of the table, labelled by its display field, and choosing one narrows every subscriber to that id | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-017          | A reader is offered only the rows she may read; another reader's record, the table name and the source's filters do not reach the browser                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-018          | A field declaring both `options` and `optionsSource` is refused at boot, naming the field                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-019          | An `optionsSource` naming a table or a display field that does not exist is refused at boot, naming it                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-020          | A `text` condition on a relationship field matches the linked record's display field, not its stored id                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-REGRESSION-5 | A desk checks its project picker at boot and finds requests by project name                                                                                       | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/filter-bar.ts` (`FilterBarField.options`, `FilterBarField.optionsSource`)
- **Shared shape**: `src/domain/models/app/table-option-source.ts`, `src/domain/models/app/pages/components/component-types/form-controls/select-option-source.ts` (`SelectOptionSourceBindingSchema`)
- **Shared server pass**: `src/presentation/render/resolve/select-option-source-resolver.ts` (reads rows through `readRowsForCaller`, replaces the binding by literal options)
- **Boot refusals**: `src/domain/models/app/pages/components/component-types/component-xor-rules.ts`
