# Component Query Gate

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/component-query-gate.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/visibility.ts` (`VisibilitySchema.query`), `src/domain/models/app/tables/condition-operators.ts` (`QueryConditionSchema`)

---

## Overview

A page can already **route** on the query string and **substitute** its value. `visibility.query` decides whether a block **exists** for the current value.

A page can draw two tabs — `link.activeWhen` reads `$query.<name>` and marks the current one — and put a different body under each.

The neighbouring predicates each read a different world, and none reads this one:

| Predicate                     | Reads                   |
| ----------------------------- | ----------------------- |
| `condition`                   | the session (`$user.*`) |
| `record`                      | the bound row           |
| `capability`                  | the caller's powers     |
| `declares` / `unlessDeclares` | the host app's config   |
| `when` / `roles`              | authentication and role |
| **`query`**                   | **the URL's own state** |

---

## US-PAGES-ACCESS-COMPONENT-QUERY-GATE: Component query gate

**As a** developer,
**I want to** show a block only while a declared query property holds a given value,
**so that** two tabs over one path can show two different bodies instead of both at once.

### Configuration

```yaml
pages:
  - name: brand
    path: /brand
    query:
      mark: { default: config, enum: [config, example] }
    components:
      # The chips — already expressible, and marked by `activeWhen`
      - type: link
        content: Your config
        props:
          href: '?mark=config'
        activeWhen:
          value: $query.mark
          equals: config
      - type: link
        content: Worked example
        props:
          href: '?mark=example'
        activeWhen:
          value: $query.mark
          equals: example

        # The bodies
      - type: container
        element: section
        visibility: { query: { name: mark, eq: config } }
        children: [...]
      - type: container
        element: section
        visibility: { query: { name: mark, eq: example } }
        children: [...]
```

The predicate is the **shared condition vocabulary**, with `name` in place of `field`: `eq`, `neq`, `in`, `notIn`, `contains`, ANDed when several are given. One matcher serves both this and `visibility.record`, so a gate written the same way in either place cannot come to mean two things.

### The value is the CLAMPED one

`page.query` never answers 400. A URL value outside the declared `enum` resolves to that property's `default`, because a query string is attacker-controlled and a stale bookmark is not an error condition. The gate therefore sees a member of `enum`, always — which is what keeps the panel from going bodyless on `?mark=whatever`, and what makes the decode rules below decidable.

### Excluded, not hidden — and recursively

An unmet gate removes the component **and its subtree** from the SSR output. It shares that with `condition`, `capability`, `record`, `when` and `roles` (US-PAGES-AUTH-COMPONENTS, `APP-PAGES-AUTH-024` … `-028`). A body the reader did not select must be absent from the bytes: a hidden one is still found by find-in-page, still selected by a reader copying the page, and still read by anything that does not honour the CSS — so "only one of these is shown" would be false to everything that reads HTML.

Unlike `condition`, which is deliberately flat and gates top-level components only, this gate **recurses into `children`**, on the reach `applyCallerCapabilityGate` already has. A tabbed body is a block inside the panel that frames it, and a predicate reaching only the outermost component could not express the one case this key exists for.

### Three refusals at boot, because every failure here is silent

A `visibility.record` typo shows a component on no rows and the author sees an empty list. A `visibility.query` typo shows it under **no URL**, while the page still looks complete because the other branch renders. Nothing observable separates "the gate never matches" from "this state is rare", so the refusal has to happen at decode or not at all.

| Refused                                      | Because                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------------- |
| a value the property's `enum` does not carry | the URL value is clamped to `default`, so the comparison can never hold |
| a `name` `page.query` does not declare       | the value is never resolved, so the gate matches nothing                |
| `gt` / `lt` / `gte` / `lte`                  | they compare numerically, and a declared `enum` holds strings           |

`contains` is exempt from the membership check: a substring of an enum member is legitimately not a member.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                             | Status |
| ------------------------ | ------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-QUERY-GATE-001 | One body renders per declared value, and the other renders under the other URL        | ✅     |
| APP-PAGES-QUERY-GATE-002 | The unselected body is absent from the HTML, never hidden with CSS                    | ✅     |
| APP-PAGES-QUERY-GATE-003 | An out-of-enum URL value clamps to the default's body, and the page still answers 200 | ✅     |
| APP-PAGES-QUERY-GATE-004 | A NESTED component is gated, where `condition` reaches only the top level             | ✅     |
| APP-PAGES-QUERY-GATE-005 | A gate that could never match is refused at boot, naming the property                 | ✅     |

### Implementation Notes

- **`-001` and `-002` are a pair and neither is sufficient alone.** `-001`'s `toHaveCount(0)` is satisfied by `display: none`, so without `-002` the gate could ship as a CSS hide and every assertion still pass. `-002` reads the served bytes.
- **`-003` is the one that fails invisibly.** A gate reading the raw URL value rather than the clamped one matches neither branch and serves an empty panel — a state no status check sees.
- **`-004` is why the filter cannot reuse `condition`'s walk.** A flat gate would leave both bodies in place.
- **The gate is read from both positions.** `extractVisibility` reads `component.visibility` and the legacy `component.props.visibility`, so the decode rules read both too — a rule reading one would decline to refuse exactly the pages written in the older spelling.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/visibility.ts` → `query`
- **Predicate**: `src/domain/models/app/tables/condition-operators.ts` → `QueryConditionSchema`, `matchesConditionOperators`
- **Decode rules**: `src/domain/models/app/pages/query-visibility-validation.ts` → family 17
- **Clamp**: `src/domain/models/app/pages/query-props.ts` → `resolvePageQueryProps`
- **Recursive gate to mirror**: `src/presentation/render/resolve/visibility-filter.ts` → `applyCallerCapabilityGate`
- **Decision**: `docs/user-stories/decisions.md` → DEC-122
- **E2E Spec**: `specs/pages/access/component-query-gate.spec.ts`

### Regression Test

| Spec ID                           | Workflow                                                                    | Status |
| --------------------------------- | --------------------------------------------------------------------------- | ------ |
| `APP-PAGES-QUERY-GATE-REGRESSION` | One page shows two different bodies under two URLs, and refuses a dead gate | `[ ]`  |

---

## Coverage Summary

| User Story                           | Title                | Spec Count | Status   |
| ------------------------------------ | -------------------- | ---------- | -------- |
| US-PAGES-ACCESS-COMPONENT-QUERY-GATE | Component query gate | 6          | Complete |
| **Total**                            |                      | **6**      |          |
