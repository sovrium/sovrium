# Page Record Visibility

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/page-record-visibility.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/visibility.ts` (`VisibilitySchema.record`)

---

## Overview

`visibility.record` renders a component only on records whose named field satisfies a predicate. It works at any depth inside a row template, and at any depth of a page bound to ONE record: by a page-level `dataSource`, by the `{ system }` arm ([DEC-114](../../../decisions.md)) or by `collection`. A detail page can therefore omit a whole **section** for a record that has nothing to put in it.

---

## US-PAGES-ACCESS-PAGE-RECORD-VISIBILITY: Page record visibility

**As a** developer,
**I want to** gate a whole section of a detail page on the record that page is bound to,
**so that** one page can serve every record without drawing an empty frame for the ones a section has nothing to say about.

### Configuration

The predicate, its operators and its two spellings are the ones a row template uses. On a top-level component, `visibility.record` is evaluated against the page's own record.

```yaml
pages:
  - name: type-detail
    path: /types/:slug
    dataSource: { table: types, mode: single, param: slug }
    components:
      - type: container
        element: section
        visibility: { record: { field: variant_count, gt: 0 } }
        children:
          - { type: text, content: Variants of $record.label }
      - type: container
        element: section
        visibility: { record: { field: variant_count, eq: 0 } }
        children:
          - { type: text, content: No variants }
```

`/types/button` draws the first section and not the second; `/types/text` draws the second and not the first. One config, one page, two bodies.

### Three rules it keeps

**The row template's record still wins inside it.** A page's own record and a nested rows binding are two `$record` namespaces, and the page-level pass already leaves a `dataSource`-bearing node's children alone for that reason. Gating the top-level array must not touch it: a predicate inside a row template is matched against the **row**. `-004` pins it.

**Omitted, never hidden.** The gate drops the component from the SSR output, exactly as it does inside a row template and as `condition` and `query` do. A section a record must not see must not be findable in the page source either.

**No new operator.** The predicate is `FieldConditionSchema`, matched by the shared `satisfiesFieldCondition` — the same pair a `table` action item's `visibleWhen` and a `button` field's `visibleWhen` already spend.

### The rail question, answered

A rail whose entries track "the sections that actually drew" is the shape a detail page wants, and there is **no join primitive** that could derive it: a row template binds one rows source, and nothing in config correlates two arrays of one body.

It does not need one. Once a page-level record gates, a rail entry carries **the same predicate its section carries**, and both read the one record the page is bound to — so they agree on every record without either knowing about the other. It is verbose (the predicate is written twice) and exact. `-003` pins it.

What that answer costs, stated plainly: the duplication is real, and a predicate changed in one place and not the other fails silently. The alternative — a "sections that rendered" fact — would have to be computed by the renderer and fed back into the same render, which is a second pass over a tree the first pass just built.

### The `collection` arm holds the same rule

A page routed by `collection` binds one record exactly as a page-level `dataSource` does, and it is the shape of every slug-routed detail page and every tag or category page. The gate holds there on the same terms: a top-level component whose `visibility.record` the record or the reader fails is left out of the document, for an anonymous visitor and a signed-in reader alike, and a dialog addressed by a trigger the rule left out waits closed.

**A gate on a node that holds its own `dataSource` still reads the page's record.** A gate is bound by a proper ancestor, never by the node itself, so `visibility.record` on a top-level list asks about the tag the page is showing and not about the posts the list is about to read. When it fails, the node is dropped before anything reads for it, and that covers a table binding and a system endpoint alike, on the node or on any child of it. `-014` and `-015` pin it.

### A gate with no record to read fails closed

A gate decides on a record, so where a component has none the answer is no. Every other answer draws a section for a reader the author wrote the gate to keep it from.

**On a page routed by `contentDir`, refused when the config loads.** An article hands a component no record: its front matter is `$frontmatter`, a different namespace. A gate written there could never fire, which is what the rule refuses on a page bound to nothing. A row template on such a page has rows, so a gate inside it stays valid and reads each row.

**Through a template, left out.** A named template can be placed on any page, and its root can hold a gate that is meaningful on one page and not on another. So the same config cannot be refused for it. Where the page hands the template no record, the component is left out: a page bound to nothing, a page routed by `contentDir`, and a page-level `dataSource` listing a table, which draws its rows and binds no single record.

**A custom 404 page bound to a system endpoint, left out.** The not-found render has no reader to read the endpoint as, so the page is drawn with no record and fills its tokens in the browser. A gated node there is left out at any depth. A custom 500 page takes the same path. `sovrium build` never reaches it: a build renders through the pipeline that does supply a reader, the read answers nothing, and the page answers 404 and writes no file.

### `responsive.<breakpoint>.children` is a child list like any other

A breakpoint's children replace the node's own at that width, and the server draws them. The record walk reaches them as it reaches `children`, on every kind of bound page and inside a row template: the gate holds at any depth and the `$record.*` tokens fill.

### A label goes with its body

`tabs.panels[i]` names `children[i]`, and `stepper.steps[i]` names `children[i]`. Those are the two components the decode rule holds to that alignment, and no other keeps a positional array beside `children`. Dropping a body and keeping its label would slide every later body under the wrong label and leave the dropped tab's own name on screen. So a record gate takes the label out with the body, on every walk that drops a child and on a page with no record, and a role gate does the same for tabs and for a stepper. The two gates run one after the other, and the second relies on the two lists still being the same length, so both must stay aligned for either to.

### A `repeat` under `mode: single` in any child list

A component bound with `mode: single` expands a `repeat` in every child list the server draws: `children`, a breakpoint's children and a slot. The element tokens fill and `visibility.item` applies in each.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                         | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PAGE-RECORD-GATE-001 | A top-level section renders only for a record that satisfies its predicate                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-002 | The gated-out section is omitted from the page source, never hidden                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-003 | A rail entry restating the same predicate follows the section it indexes                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-004 | A row template's own record shadows the page record inside it                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-005 | A section gated on `isNotEmpty: true` renders only for a record whose field has a value, and one gated on `isEmpty: true` renders for a record whose field is missing or an empty text. The two spellings of empty are answered alike                                                             | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-006 | The presence flags read an empty multi-select, an empty JSON list and an empty JSON object as empty, and a list or object holding anything (even a null) as a value                                                                                                                               | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-007 | An operand written `$currentUser.id` is the reader: an `eq` gate on the record owner draws for the owner alone, and its `neq` twin for every other reader, through one config and one record                                                                                                      | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-008 | `contains: $currentUser.id` on a multi-value user field draws for a reader the list holds, and not for one it does not                                                                                                                                                                            | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-009 | An anonymous reader never passes an `eq: $currentUser.id` gate, and the page still answers and draws the record                                                                                                                                                                                   | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-010 | On a collection page, a top-level component whose `visibility.record` the record fails is absent from the page source, for an anonymous visitor, while the record that satisfies it draws it through the same config                                                                              | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-011 | On a collection page, a top-level `eq: $currentUser.id` gate draws for the record owner alone: an anonymous visitor and a signed-in non-owner get neither the component nor its text in the page source                                                                                           | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-012 | On a collection page, a nested gate is matched against the page record, and a gate inside a row template against its row                                                                                                                                                                          | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-013 | On a collection page, a dialog whose only trigger a top-level `visibility.record` rule leaves out stays closed, and on a record where the rule shows the trigger it stays closed until the trigger opens it                                                                                       | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-014 | On a tag page, a gated post list bound to its own table is left out with its rows when the tag fails the predicate, and gated curator tools reach the curator alone                                                                                                                               | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-015 | On a collection page, a gated-out top-level node puts no system row in the page source, whether the node reads the system endpoint itself or a child of it does, while a record satisfying the gate draws those rows                                                                              | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-016 | On a collection page, a gate inside `responsive.<breakpoint>.children` is applied at any depth, a failing node is absent from the page source, and a kept node prints the record                                                                                                                  | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-017 | On a page bound with `mode: single`, a gate inside a breakpoint's children is applied the same way                                                                                                                                                                                                | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-018 | On a page bound to a system detail endpoint, a gate inside a breakpoint's children is applied the same way                                                                                                                                                                                        | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-019 | Inside a row template, a gate in a breakpoint's children is matched against each row, so a failing row leaves it out and a passing row keeps it                                                                                                                                                   | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-020 | An `eq: $currentUser.id` gate inside a breakpoint's children draws for the record owner alone, for neither an anonymous visitor nor another signed-in reader                                                                                                                                      | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-021 | A `visibility.record` written on a component of a page routed by `contentDir` is refused when the config loads, naming the rule                                                                                                                                                                   | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-022 | A named template whose root holds a gate is left out on a page routed by `contentDir`, while the same template draws on a page whose record passes, and a row template on the `contentDir` page still matches its gate against each row                                                           | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-023 | A named template whose root holds a gate is left out on a page bound to nothing, and the page still answers                                                                                                                                                                                       | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-024 | A top-level gate on a page whose page-level `dataSource` lists a table is left out, and the page still answers                                                                                                                                                                                    | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-025 | On a custom 404 page bound to a system endpoint, a gated node is absent from the page source at any depth, and the page still answers with the status of a missing page                                                                                                                           | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-026 | Under a component bound with `mode: single`, a `repeat` in a breakpoint's children or in a slot draws one copy per element on the server, a `visibility.item` child appears only in the copy it matches, and no element token reaches the document                                                | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-027 | A tab whose body a record gate drops has no label anywhere in the page source, the remaining bodies open under their own labels beside a role gate, on a collection page, under `mode: single`, in a row template and on a page with no record, and a reader passing every gate gets all the tabs | ✅     |
| APP-PAGES-PAGE-RECORD-GATE-028 | A step whose body a record or role gate drops has no label in the page source, and the rail walks the remaining bodies in order                                                                                                                                                                   | ✅     |

### Implementation Notes

- **`-001` and `-002` are read together.** The first counts what is drawn, the second reads the served bytes, so a CSS hide cannot pass for an omission.
- **`-004` keeps the two `$record` namespaces apart**: the page's record outside a row template, the row inside it.
- **`-007` to `-009`: the reader as an operand.** `$currentUser.id` is resolved as it is in a `dataSource.filter`, by the same resolver, so the two cannot drift. Pointers: `isVisibleForRecord` in `src/presentation/render/resolve/record-visibility.ts`, `resolveScalar` in `src/presentation/render/resolve/current-user-resolver.ts`.
- **`-014` and `-015` watch what a dropped node would have read.** Each draws the rows on the record satisfying the gate first, so the absence on the other record is about the gate and never about an empty table.
- **`-026` to `-028`: labels and bodies.** The positional arrays are listed in `LENGTH_RULES` (`component-xor-rules.ts`): `tabs.panels` and `stepper.steps`. A breakpoint's children have no label array of their own.
- **Every criterion contrasts two records against one config.** A single-record assertion passes identically against a page that simply never declared the other section.
- **`-005` — "has a value" on a detail page.** A contact page must draw its Call section only for a contact with a phone. The comparison operators cannot say it: `neq: ''` matches a NULL phone (the stringified value reads `"null"`) and draws a `tel:` link with nothing to dial, and `gt` is numeric. The presence flags `isEmpty: true` / `isNotEmpty: true` join the shared operator vocabulary and treat NULL, a missing key and `''` as empty. Three records against one config — a number, a NULL, an empty text — so a gate that honours only one spelling of empty fails.
- **`-006` — one empty rule.** The presence flags read emptiness by the rule every surface shares: a value is empty when it is missing, NULL, `''`, `[]` or `{}`, and nothing else is — `0`, `false`, a blank space, `{"browser": null}` and `[null]` are values. A table view and the records API use the same rule, and so do an action's `visibleWhen` and a cell's `cellStyle`. Pointer: `isEmptyValue` in `src/domain/models/app/tables/condition-operators.ts`.
- **Which pages have no record is decided in one place.** `applyPageLevelRecordBinding` returns the page untouched when there is no record to bind: a page with no binding, a `contentDir` page, a page-level list. Its no-fetcher branch appends the client marker. Both are where gated nodes are left out, stopping at a node holding its own `dataSource`, whose children read their own rows. `hostRecord` is defined on a collection page, whose gates have already been applied.
- **`-021` refuses only what is written on the page.** The decode rule walks a page's own tree and cannot see through a template reference, and the same template is valid on another page, so `-022` is a render-time answer by necessity and not a second opinion.
- **What the gate does and does not protect.** It decides what the page DRAWS. Read permission belongs on the table: rows under a gated node are read with the reader's own identity and through the table's own gates.

### Implementation References

- **Gate**: `src/presentation/render/resolve/record-visibility.ts` → `filterChildrenForRecord`
- **The page-bound record**: `src/presentation/render/resolve/page-system-record-binding.ts` → `substitutePageComponents`
- **The `collection` record**: `src/presentation/render/resolve/page-collection-resolver.ts` → `substituteRecordInPageComponents`
- **The dialog mark both sites spend**: `src/presentation/render/resolve/overlay-triggers.ts` → `markAddressedDialogs`
- **The walk every child list goes through**: `src/presentation/render/resolve/component-slot-walk.ts` → `walkComponentSlots`
- **Where a page ends up with no record**: `src/presentation/render/resolve/page-system-record-binding.ts` → `applyPageLevelRecordBinding`, `bindSystemRecord`
- **The refusal**: `src/domain/models/app/pages/record-visibility-validation.ts` → `recordVisibilityViolations`
- **The walk that gates children**: `src/presentation/render/resolve/collection-template-substitution.ts` → `substituteRecordInCollectionTemplate`
- **Decode rule**: `src/domain/models/app/pages/record-binding-walk.ts` → `boundNodesOf`
- **Decision**: `docs/user-stories/decisions.md` → DEC-123
- **E2E Spec**: `specs/pages/access/page-record-visibility.spec.ts`

### Regression Test

| Spec ID                                   | Workflow                                                                                                   | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-PAGE-RECORD-GATE-REGRESSION`   | A detail page draws one body per record, omits the other, and keeps its row templates on their own records | `[ ]`  |
| `APP-PAGES-PAGE-RECORD-GATE-REGRESSION-2` | A contact page offers a Call section only to a contact whose phone has a value                             | `✅`   |
| `APP-PAGES-PAGE-RECORD-GATE-REGRESSION-5` | A collection page binds its nested gates as a detail page does                                             | `✅`   |

---

## Coverage Summary

| User Story                             | Title                  | Spec Count | Status   |
| -------------------------------------- | ---------------------- | ---------- | -------- |
| US-PAGES-ACCESS-PAGE-RECORD-VISIBILITY | Page record visibility | 28         | Complete |
| **Total**                              |                        | **28**     |          |
