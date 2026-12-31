# Row Visibility

> **Feature Area**: Pages - Per-row component visibility
> **Schema**: `src/domain/models/app/pages/components/visibility.ts#VisibilitySchema`, `src/domain/models/app/tables/condition-operators.ts#FieldConditionSchema`
> **E2E Specs**: `specs/pages/data-components/row-visibility.spec.ts`

---

## Overview

`$record.*` interpolation changes what a row SAYS: it fills a row template's text and props from the record it was expanded from. `visibility.record` changes what a row HAS. `visibility.condition` answers a different question: it resolves `$user.*` against the SESSION, once per request, before any data source has been resolved, so its answer is identical on every row of a list.

The common shape is a "Declare" link on the rows that have not been declared, or a "Renew" button on the rows that are expiring.

`visibility.record` is evaluated server-side as each row is expanded from its template, against that row's own record, and reaches any depth of the template rather than only its outermost children. It composes with the session gates rather than replacing them: a component may carry both, and both must pass.

**Competitive context**: Airtable and Notion express per-row conditionality through view filters, which remove the whole ROW; Retool exposes a per-cell JavaScript expression, which is code. Sovrium's is neither — it is a declarative predicate on ONE element inside a row, so a row can stay visible while an affordance on it does not.

---

## US-PAGES-DATA-COMPONENTS-ROW-VISIBILITY: Per-row component visibility

**As a** developer,
**I want to** gate a component inside a row template on that row's own record,
**so that** an affordance appears only on the rows it applies to, without removing the rows it does not.

### Configuration

```yaml
tables:
  - name: exports
    fields:
      - name: title
        type: single-line-text
      - name: declared
        type: single-line-text
pages:
  - name: exports
    path: /exports
    meta:
      lang: en-US
      title: Exports
      description: Design system exports
    components:
      - type: list
        dataSource:
          table: exports
        children:
          - type: text
            content: '$record.title'
          # Every row gets this one
          - type: link
            content: Open
            props:
              href: /exports
          # Only the undeclared rows get this one
          - type: link
            content: Declare
            visibility:
              record:
                field: declared
                eq: 'no'
            props:
              href: /declare
```

The same gate as a reusable `components[]` template, which is where a row
affordance normally lives once more than one page shows the list:

```yaml
components:
  - name: declare-export-link
    type: link
    content: Declare
    visibility:
      record:
        field: declared
        eq: 'no'
    props:
      href: /declare
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                   | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ROW-VISIBILITY-001          | A link inside a list row renders only on the rows whose record satisfies the predicate                                                                                                                      | ✅     |
| APP-PAGES-ROW-VISIBILITY-002          | A hidden element is OMITTED from the row, not hidden with CSS                                                                                                                                               | ✅     |
| APP-PAGES-ROW-VISIBILITY-003          | The gate reaches any depth of a row template, and spends the shared operator vocabulary                                                                                                                     | ✅     |
| APP-PAGES-ROW-VISIBILITY-004          | The gate is refused at boot outside a row context, and when it names no operator                                                                                                                            | ✅     |
| APP-PAGES-ROW-VISIBILITY-005          | A row whose every child is gated away renders no row wrapper, while a row with a survivor still renders exactly one                                                                                         | ✅     |
| APP-PAGES-ROW-VISIBILITY-REGRESSION   | User can complete the full per-row visibility workflow                                                                                                                                                      | ✅     |
| APP-PAGES-ROW-VISIBILITY-006          | `isEmpty: true` and `isNotEmpty: true` treat a missing value and an empty text alike, so a "Call" link shows only on the rows that have a phone number                                                      | ✅     |
| APP-PAGES-ROW-VISIBILITY-REGRESSION-2 | A contact list offers Call only where a number exists, whether the empty phone is missing or blank                                                                                                          | ✅     |
| APP-PAGES-ROW-VISIBILITY-007          | A gate on a checkbox compares booleans: `eq: true` keeps a component on the ticked rows, `eq: false` on the unticked ones, and `neq: true` on the unticked ones only, on SQLite and PostgreSQL alike        | ✅     |
| APP-PAGES-ROW-VISIBILITY-008          | The integer form `eq: 1` of a checkbox gate keeps a component on exactly the rows a `dataSource.filter` with `value: 1` lists (the ticked ones), and `neq: 1` on the others, on SQLite and PostgreSQL alike | ✅     |
| APP-PAGES-ROW-VISIBILITY-REGRESSION-3 | A checklist badges its ticked and open tasks through checkbox gates on both engines                                                                                                                         | ✅     |
| APP-PAGES-ROW-VISIBILITY-009          | A gate whose operand is `$currentUser.id` is matched against the reader on every row: each member sees an owner-only link on their own rows and on no other                                                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/visibility.ts` → `VisibilitySchema.record`
- **Predicate**: `src/domain/models/app/tables/condition-operators.ts` → `FieldConditionSchema` + `satisfiesFieldCondition`
- **Evaluation**: `src/presentation/render/resolve/record-visibility.ts` → `filterChildrenForRecord`, applied at the three sites in `src/presentation/render/resolve/data-source-resolver.ts` that expand or substitute a template against a record
- **Decode rules**: `src/domain/models/app/pages/page-binding-validation.ts` → `recordVisibilityViolations`

### Implementation Notes

- **`condition` and `record` look alike and ask different questions.** `condition` reads `$user.*` from the session, once per request, before any row exists — inside a row template it returns the same answer on every row. `record` reads a field of the bound record, once per row. Neither can substitute for the other, and a component may carry both.
- **Omitted, not hidden.** The session gates inject `display: none` so the DOM survives for client-side rehydration. There is nothing to rehydrate here, and a link that must not exist for this record must not be findable in the page source either.
- **The predicate reuses `FieldConditionSchema`.** It is the vocabulary a `table` action item's `visibleWhen` and a `button` field's `visibleWhen` already spend, matched by the same `satisfiesFieldCondition` — not a fourth spelling of "show this on some records and not others". It is deliberately NOT `FilterOperatorSchema`, which is the DB-QUERY vocabulary: that one decides which rows are fetched, this one decides what is drawn on a row already in hand.
- **Two decode refusals, both needing context a field schema cannot see.** A component with no record-binding ancestor is never expanded against a record, so its predicate could never fire and the component would render unconditionally — the opposite of what its author wrote, silently. And a predicate naming a field but no operator matches every record, because the matcher ANDs the operators it is given. Both live in `collectPageBindingViolations`; a `Schema.check` wrapping the node would re-key the published property universe (see that module's header).
- **The ancestor is PROPER, never self.** A `record-field` with its own `dataSource` resolves that source after visibility would already have been decided, so it cannot gate itself on the record it is about to fetch.
- **"Has a value" is its own operator** (`-006`). A text column holds "nothing" in two spellings — NULL for a value never set, `''` for one cleared — and the comparison operators cannot say "this field has a value" across both: `eq` compares the stringified value (NULL reads as `"null"`), so `neq: ''` matches a NULL row and draws a `tel:` link with nothing to dial, and `gt` is numeric. `isEmpty: true` / `isNotEmpty: true` join the shared vocabulary and treat NULL, a missing key and `''` as empty — the rule the record filters apply — so the same predicate means the same thing in `visibility.record`, a `table` action's `visibleWhen`, a `button` field's `visibleWhen` and a column's `cellStyle[].when`. They take `true` only: `isEmpty: false` would be a second spelling of `isNotEmpty: true`, so it is refused at decode.
- **A misspelled operator is a different defect with a different owner.** The excess-property reporter refuses it by name on the boot path. A bare `Schema.decodeUnknownSync` over `VisibilitySchema` would DROP the unknown key and leave exactly the operator-less predicate the second rule above catches — which is why both layers are asserted.
- **A row left with nothing renders no wrapper** (`-005`, [DEC-137](../../../decisions.md)). `expandDataSourceChildren` synthesizes the wrapper (`'li'` at the top level, `'div'` one template down), which no config node names, so a record that gates away _every_ child of its template produces no `<li>` at all: no page weight, and no empty list item for a screen reader to announce. A template with _no_ children at all is unaffected, because `expandDataSourceChildren` short-circuits before the map.
- **A checkbox is compared as a yes/no, not as what the engine stores** (`-007`, `-008`, [DEC-470](../../../decisions.md), [DEC-471](../../../decisions.md)). SQLite stores a ticked box as `1` and PostgreSQL hands back a boolean; the gate reads the stored value through the field's type, as `dataSource.filter` does, before it compares. A literal compared with a checkbox is read through the field's type in both the filter and the gate, so `1` / `"true"` mean ticked and `0` / `"false"` unticked everywhere.

---

## Coverage Summary

| User Story                              | Title                        | Spec Count | Status |
| --------------------------------------- | ---------------------------- | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-ROW-VISIBILITY | Per-row component visibility | 9          | `[x]`  |
| **Total**                               |                              | **9**      |        |
