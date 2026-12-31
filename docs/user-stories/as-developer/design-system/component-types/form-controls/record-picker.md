# Design System — `record-picker`

> **Feature Area**: Design System — the UI kit's cross-table linking control
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/record-picker.ts`
> **E2E Spec**: `specs/design-system/component-types/form-controls/record-picker.spec.ts`
> **Decision**: [DEC-140](../../../../decisions.md) — overturns
> [DEC-130](../../../../decisions.md) for the UNBOUND case, and only for that

---

## Overview

A `record-picker` searches another table and links the row it finds. The reader
types a name; the server matches it; the row is linked by whatever column names
it, never by its id.

**This type is the UNBOUND spelling** (DEC-140). A `relationship` COLUMN resolves
to this widget wherever it is bound — in a grid cell, in a crud-form, in a record
drawer — with no `type: record-picker` written anywhere. The type serves a page
with no column to dispatch from: a filter bar, a console panel, a step of a
sequence that writes somewhere else.

**`select` is not this, in its own words.** `select-option-source.ts` anticipated
the control and declined to be it: _"A picker over a large table is a DIFFERENT
capability — a searchable, debounced, server-side candidate fetch … and is
deliberately NOT expressed here."_ The difference is boundedness. A `select`
resolves its options server-side BEFORE render and inlines them into the HTML,
which is why it caps at 100 (hard max 1000) — an uncapped bind would inline a
table into a page. A picker inlines nothing: one capped page per keystroke, and
it says when there are more.

The category's v1 token STYLING contract stays in
[`../form-controls-gaps.md`](../form-controls-gaps.md). This file carries
`record-picker`'s own behavioural claims.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RECORD-PICKER: search another table and link the row you find

**As a** developer building a page that is not a form,
**I want to** declare a searchable picker over one of my tables,
**so that** a reader can link a record by typing its name, without me building a
search box, a candidate endpoint and a debounce by hand.

### Configuration

```yaml
- type: record-picker
  dataSource:
    table: companies
    displayField: name # what a row is CALLED — omit and it searches by id, and says so
    filter: [{ field: city, operator: eq, value: Lyon }]
    pageSize: 20
  allowCreate: true
  multiple: true
  maxLinked: 3
  props: { label: Companies }
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                    | Status |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-001        | Candidates are matched server-side against `displayField`, and the chosen row links by its name                                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-002        | With no `displayField` the picker offers ids and says so, rather than guessing a column                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-003        | The source `filter` is enforced on the server, so a replayed request cannot widen the candidate set                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-004        | One capped page is fetched, the next is offered, and a total appears only once the list is complete                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-005        | `allowCreate` creates the missing record from the typed text, and refuses by naming the column that blocks it                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-006        | `multiple` accumulates chips, and `maxLinked` closes the search at the cap                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-REGRESSION | An author searches a scoped table, creates what is missing, and fills a capped multi-link                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-007        | With `multiple`, each linked record is a removable chip inside the input, removed by its own button or by Backspace in the empty input                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-008        | The open list is the one a combobox opens: one panel named by the picker's label, a row per candidate, the linked rows marked chosen                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-009        | Chips that fill the input's width wrap to a new line inside it, and the page never scrolls sideways                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-010        | `defaultValue` links its records when the page opens, shown by their names as chips, without a search being sent                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-011        | A `defaultValue` naming records the reader may not read shows none of their names                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-012        | The open list's panel, rows and « N of M » count carry `data-slot` names, single or multiple, and the `record-picker` entry's `content`, `item` and `count` parts reach them | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-013        | A class in the `record-picker` entry's `item` part wins over the picker's own row spacing, single or multiple                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-014        | Escape in the search box closes the picker's open list only; inside a drawer, the next Escape closes the drawer                                                              | ✅     |

### E2E spec ID → file mapping

| Spec IDs                                                            | File                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| APP-DESIGN-SYSTEM-COMPONENT-RECORD-PICKER-001 .. -014 + -REGRESSION | `specs/design-system/component-types/form-controls/record-picker.spec.ts` |

### A design reaches the open list (`-012`, DEC-1829)

The single picker's panel and rows carry `combobox-content` and `combobox-item`, the names its
multiple twin's panel already carries, and the count under them `record-picker-count`. The
`record-picker` entry has parts `content`, `item` and `count`. Out of
scope: the relationship field of a crud form and a grid
cell's picker, drawn elsewhere; the picker's search behaviour.

The entry's classes win over the picker's own: a design's `p-4` on `item` pads every row by 1rem,
whatever spacing the row drew before (`-013`). Escape in the search box closes the open list and
nothing else; with the list closed, Escape reaches the drawer or dialog around the picker (`-014`).

### One control for several values, and a starting set (`-007` to `-011`, DEC-1822)

Choosing several records and choosing several fixed options are one gesture for
the reader, so they are one control. With `multiple`, the picker draws what is
linked the way a `combobox` with `multiple` and `chips` does: removable chips
inside the input, the input wrapping as they fill it, a chip removed by its
« Remove <name> » button or by Backspace in the empty input (`-007`, `-009`).
Its open list is the combobox's: one panel, one row per candidate, a linked row
marked chosen (`-008`). No key is added.

`defaultValue` is the record, or with `multiple` the list of records, linked
when the page opens, by id. The names are resolved on the server as the reader,
before the page is drawn: the reader sees the chips at once and the picker sends
no search to show them (`-010`). The same resolution is the guard of `-011`: a
starting record the reader may not read is not drawn, and its name never reaches
the page. A list without `multiple: true` is refused at boot, naming `multiple`
(`APP-PAGES-COMBOBOX-015`).

```yaml
- type: record-picker
  dataSource: { table: clients, displayField: name }
  multiple: true
  defaultValue: ['12', '31']
  props: { label: Clients }
```

### The source `filter` is enforced on the server (`-003`)

`select`'s resolve-ahead design keeps the table name and any `filter` out of the
client bundle. **A picker cannot, and must not pretend to** — its whole mechanism
is a live query from the browser, so the table it names is visible there. That is
acceptable while three things hold:

1. the table is the OPERATOR's own, declared in their own config — not a secret
   from the operator's own signed-in users;
2. candidate reads go through the ordinary records route, so RBAC and field-level
   permissions apply unchanged, and an unauthorised caller gets **404** rather
   than a filtered list (standing rule S1, anti-enumeration);
3. **`filter` is applied server-side on every page and every keystroke.** A filter
   enforced only in the island is a filter that does not exist.

`-003` captures the picker's own candidate request and replays it outside the
island, so the filter is asserted on the server's answer and not on the rendered
list.

The seeded set is chosen so the filter and the search cannot be confused for one
another — `Acme` matches two rows, `city = Lyon` matches three, and their
intersection is exactly one. A set where the two happened to agree would let a
picker that applied only one of them pass.

### Why `displayField` is optional here and required on `select`

Not an inconsistency. A `select` without one renders a list of blank labels — a
control that validates and shows nothing, which is worse than a boot error. A
picker without one degrades to something honest and still usable: it offers ids
and announces that it is searching by id, which is a state the console draws.
Guessing a column (`name`, the first text field) would work on the table in front
of you and fail silently on the next.

### Not specified here

**The bound renderings.** The picker also appears
in a form, in a grid cell, in a record drawer and read-only. Three of those four
are the `relationship` column's dispatch — they
belong to
`US-PAGES-DATA-COMPONENTS-DATA-TABLE-RECORD-PICKER`. Only the standalone control
is specified here.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/record-picker.ts`
  (`RecordPickerTypeLiteral`, `RecordPickerSourceSchema`, `recordPickerFields`)
- **Catalogue**: `component-types/form-controls/index.ts` barrel (what
  `catalogedTypesOf` reads), `component-types/index.ts` (`allComponents`,
  `ComponentTypeSchema`), `catalog.ts` (`COMPONENT_TYPE_PURPOSES`)
- **Specimen**: `catalog-specimens/index.ts` — a `needs-data-source` refusal, like
  `record-field` beside it. The console is bound to no table of yours, and binding
  it to one is what the confidentiality bound forbids
- **Shared picker machinery**: the grid editor's picker machinery —
  `islands/data-table/editors/fetching-picker.tsx`, `option-listbox.tsx`,
  `picker-search-box.tsx`, `use-candidate-search.ts`, `shared/record-candidates.ts`
  — and the crud-form control at `islands/parts/crud-form/record-picker-field.tsx`.
  A second search implementation beside these is the drift this type must not cause
