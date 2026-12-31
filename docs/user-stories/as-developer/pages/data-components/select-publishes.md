# Select Publishes

> **Feature Area**: Pages - Data Components
> **E2E Specs**: `specs/pages/data-components/select-publishes.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/data-source-publishers.ts` (`SharedFilterPublisherSchema`, `SharedFilterRangePublisherSchema`)

---

## Overview

`bindTo` + `sharedFilter` describes a component that **consumes** a published param bag. `publishes` describes the control that fills it.

So a config author declares both halves: the subscriber, and what it listens to.

---

## US-PAGES-DATA-COMPONENTS-SELECT-PUBLISHES: Shared-filter publisher

**As a** developer,
**I want to** declare a choice control that drives a sibling grid's reads,
**so that** a filter bar over a system endpoint is config rather than a bespoke island.

### Configuration

```yaml
components:
  - type: select
    props: { id: automation-filter, label: Filter by automation }
    dataSource:
      system: { endpoint: /api/admin/automations, rowsKey: automations }
      valueKey: name
      labelKey: name
    publishes: { bindTo: runs-filter, param: automationName }
  - type: select
    props: { id: status-filter, label: Filter by status }
    options:
      - { value: completed, label: Success }
      - { value: failed, label: Failed }
    publishes: { bindTo: runs-filter, param: status }
  - type: table
    dataSource:
      system:
        endpoint: /api/admin/automations/runs
        bindTo: runs-filter
        sharedFilter: {}
```

### One channel, many contributors

`publishes.bindTo` names the **channel**, deliberately with the same key name a subscriber uses — because it is deliberately the same string, and a validator comparing `bindTo` to `bindTo` is one a reader can check by eye.

It is **not** the publisher's own component id. The runs directory needs two selectors ("Filter by automation", "Filter by status") driving **one** grid, and a subscriber's `bindTo` names a single channel. Both publish on `runs-filter`, each contributing its own `param`, and the grid merges the bag.

Making the channel explicit rather than defaulting to the control's `props.id` is the point: a select's id is also its form-control id, and overloading it would silently make every id-bearing select a publisher, with collisions decided by whichever rendered last.

### `param` is required

There is no defensible default, for the reason `labelKey` and `displayField` have none. Guessing the control's `props.id` would publish `?automation-filter=` to an endpoint that reads `?automationName=` — a filter that validates and narrows nothing.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                           | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SHARED-FILTER-PUBLISH-001 | Both publishers render beside the grid they drive                                                                                                                                                                                                   | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-002 | A publisher's selection reaches the subscribed grid's request                                                                                                                                                                                       | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-003 | Two publishers on one channel merge into ONE request                                                                                                                                                                                                | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-004 | A channel that could never work is refused at boot                                                                                                                                                                                                  | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-005 | A toggle group publishes its pressed item as a condition, and releasing it restores every record                                                                                                                                                    | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-006 | A multiple toggle group publishes every pressed item, which an `in` condition reads as any of them                                                                                                                                                  | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-007 | A switch contributes its condition while on, comparing the declared `value`, and withdraws it when turned off                                                                                                                                       | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-008 | A pressed toggle with no `value` compares its field with true                                                                                                                                                                                       | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-009 | A slider publishes an upper bound once its value is set                                                                                                                                                                                             | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-010 | A date range picker publishes its period as two conditions on one date field, both ends included                                                                                                                                                    | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-011 | A date range picker with `params` publishes its first and last day as two request params                                                                                                                                                            | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-012 | A search box publishing `q` narrows the grid by full-text search, combined with a condition on the same channel                                                                                                                                     | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-013 | A search box declaring neither `scope: page` nor `publishes`, or both, is refused at boot                                                                                                                                                           | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-014 | A search box with `scope: subscribers` is refused at load, naming `publishes`                                                                                                                                                                       | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-015 | A channel holding a search box publishing `q` and a date range picker publishing `params` lets a subscriber consume `q`, `from` and `to`: the period ends count as keys the channel publishes                                                       | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-016 | A subscriber consuming a key no publisher on that channel offers is still refused, and the refusal lists the date range picker's two keys among the published ones                                                                                  | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-017 | A switch publishing a request param with `url: true` keeps its state in the page address: after a reload it is on again and the grid asks with the value again, and turning it off withdraws the value from the address                             | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-018 | A switch turned off on a grid bound to a system read leaves the grid's own static `query` value in the request, instead of dropping the param                                                                                                       | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-019 | A select publishing a param in the page address from inside a popover's panel narrows the grid from the address on the first read, and shows the address's value when the panel opens and after a reload, as the same select drawn on the page does | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-020 | A switch publishing a param in the page address from inside a popover's panel narrows the grid from the address on the first read, and shows itself on when the panel opens and after a reload, as the same switch drawn on the page does           | ✅     |
| APP-PAGES-SHARED-FILTER-PUBLISH-021 | A two-thumb slider publishing `{ bindTo, field }` narrows the channel to the records whose field lies between its two ends, both included, and follows each thumb                                                                                   | ✅     |

### Every control publishes (`-005` … `-014`)

A choice is not the only control a reader narrows data with. `toggle-group`, `switch`, `toggle`, `slider`, `date-range-picker` and `search-input` take `publishes` too, in either form: `{ bindTo, param }` (a request param) or `{ bindTo, field, operator }` (one condition on the channel, combined with AND with every other control's). Each turns its value into the contribution its kind calls for:

- `toggle-group`: the pressed item's value; under `toggleType: multiple` the pressed values comma-joined, read by `in` as any of them. Nothing pressed withdraws the contribution.
- `switch` and `toggle`: the condition while on, comparing `value` (default `true`); off withdraws it. Off is never `field eq false`.
- `slider`: its value once it is set — on release, not on every step the thumb passes.
- `date-range-picker`: its own publisher, `{ bindTo, field }` for two conditions on one date field (`gte` the first day, `lte` the last, both ends included) or `{ bindTo, params: { from, to } }` for two request params.
- `search-input`: `{ bindTo, param: q }`, the records API's full-text search. A box that publishes needs no `scope`; a box declares `scope: page` or `publishes`, and declaring neither or both is refused at boot. `scope: subscribers` is refused at load, naming `publishes`.

A period published as two request params, which the grid on its channel merges into its read:

```yaml
components:
  - type: date-range-picker
    label: Period
    presets: [this-month]
    publishes:
      bindTo: period
      params: { from: from, to: to }
  - type: table
    dataSource:
      table: deals
      bindTo: period
      sharedFilter: { params: [from, to] }
```

### Implementation Notes

- **`-003` is the assertion a one-publisher-per-subscriber design could not satisfy** — both params in ONE request.
- **A config `select` is an island, not a native `<select>`.** `selectOption` throws "Element is not a `<select>` element"; the spec clicks the combobox and picks the option, so it fails on the behaviour rather than on how it was driven.
- **Two decode refusals**: two publishers contributing the same param to one channel (each emit overwrites the other, no defensible precedence), and a subscriber consuming a key its channel never publishes. Both are scoped to a channel some `publishes` on the page claims, so a scalar `search-input` publisher and a publisher living off-page are skipped rather than refused.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source-publishers.ts` → `SharedFilterPublisherSchema` (param or condition), `SharedFilterRangePublisherSchema` (a period)
- **Consumer**: `src/domain/models/app/pages/components/component-types/form-controls/select.ts` → `publishes`
- **Subscriber half**: `SharedFilterBindingSchema`, `src/presentation/islands/hooks/use-shared-filter.ts`
- **Decode rules**: `src/domain/models/app/pages/shared-filter-validation.ts`
- **E2E Spec**: `specs/pages/data-components/select-publishes.spec.ts`

### Regression Test

| Spec ID                                        | Workflow                                                                                                                                                | Status |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SHARED-FILTER-PUBLISH-REGRESSION`   | Two config selects drive one subscribed grid, merging both params into one request                                                                      | `[ ]`  |
| `APP-PAGES-SHARED-FILTER-PUBLISH-REGRESSION-2` | A sales lead narrows the pipeline with a toggle group, a switch, a toggle, a slider, a period and a search box, each through a condition on the channel | `[ ]`  |

---

## Coverage Summary

| User Story                                | Title                   | Spec Count | Status   |
| ----------------------------------------- | ----------------------- | ---------- | -------- |
| US-PAGES-DATA-COMPONENTS-SELECT-PUBLISHES | Shared-filter publisher | 21         | Complete |
| **Total**                                 |                         | **21**     |          |
