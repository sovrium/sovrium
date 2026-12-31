# Record Null Substitution

> **Feature Area**: Pages - Data Components
> **E2E Specs**: `specs/pages/data-components/record-null-substitution.spec.ts`
> **Schema**: no new key — `src/domain/models/app/pages/substitute-record-vars.ts` (the `$record.*` grammar)

---

## Overview

A `$record.<field>` token resolves the same way wherever a template is filled: the page renderer, a kanban card and a search result.

| Input                  | Prints      |
| ---------------------- | ----------- |
| a value                | the value   |
| a missing field        | nothing     |
| a non-string value     | `String(v)` |
| an explicit **`null`** | nothing     |

---

## US-PAGES-DATA-COMPONENTS-RECORD-NULL-SUBSTITUTION: Record null substitution

**As a** developer,
**I want to** a record field that is null to render as nothing, and a template to be able to name a fallback,
**so that** a page bound to a nullable column is named by something rather than by the word `null`.

### Configuration

```yaml
pages:
  - id: link-detail
    path: /links/:slug
    dataSource:
      system: { endpoint: /api/admin/links/:slug, param: slug, recordKey: link }
    components:
      - { type: text, element: h1, content: '$record.title|$record.slug' }
```

### One coercion

`$record.*` reaches every string leaf of a bound subtree. A null resolves to nothing, and a template may name a second candidate.

A missing field and an explicit `null` both render as the empty string. The renderer, the kanban card template and the search island all delegate to `src/domain/models/app/pages/substitute-record-vars.ts`.

`null` renders as nothing because that is what a null column MEANS to a reader. `String(null)` is a JavaScript detail leaking into a document.

### A fallback chain

A heading that says nothing is no better than one that says `null`, so a template may name a fallback:

```
$record.title|$record.slug
```

resolves to the first candidate that is non-empty after the coercion above, and to the empty string when none is. Falling back on an EMPTY string as well as on a null is deliberate: an empty title is exactly as unusable as an absent one, and it makes the chain and the coercion one rule rather than two.

### Why the composition is in the config

`title ?? slug` is a DISPLAY decision. Sovrium's rule is that a read endpoint publishes facts and the console composes them ([DEC-117](../../../decisions.md)); a `displayTitle` field pre-composed by the endpoint is the shape that rule exists to refuse, and it would have to be re-published by every endpoint whose title column is nullable. [DEC-118](../../../decisions.md) records the alternatives and why this one carried.

### The delimiter is un-spaced, and each continuation is spelled in full

`'$record.name | Sovrium'` is a real page-title template. It does NOT chain: the space breaks the `|$record.` continuation, so the literal pipe survives untouched. `'$record.a|b'` is likewise unchanged — only `$record.` continues a chain. A greedier rule would delete the site name from every page using that convention.

### What stays out of scope

A chain is a TEMPLATE, not a whole reference: `isRecordFieldRef` still answers `false` for one, so a chain does not inherit the decode-time value-check exemption a bare `$record.<field>` gets. `recordFieldRefsIn` reports both of its names, so the decode rule that refuses a reference with no record to resolve it against still sees a chain.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                | Status |
| ------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-NULL-001 | A null field renders as nothing in a heading, never the word `null`                      | ✅     |
| APP-PAGES-RECORD-NULL-002 | A null field substituted into a prop renders as nothing                                  | ✅     |
| APP-PAGES-RECORD-NULL-003 | A null numeric field renders as nothing, and a real zero still renders                   | ✅     |
| APP-PAGES-RECORD-NULL-004 | A fallback chain names the page from the next field                                      | ✅     |
| APP-PAGES-RECORD-NULL-005 | The chain prefers the first field, and a spaced pipe stays literal                       | ✅     |
| APP-PAGES-RECORD-NULL-006 | A list metadata entry bound to an empty lookup renders as nothing, never the word `null` | ✅     |

### Implementation Notes

- **Every null case is paired with a POSITIVE CONTROL on the same page.** Without them an implementation could green the whole file by rendering nothing at all.
- **`-003` is the discriminator against "drop anything falsy".** A real `0` is the number a click counter most often holds, and it must survive.
- **`-005`'s second half is the guard on the delimiter.** A greedier chain grammar would swallow `'$record.slug | Sovrium'` and delete the site name from every page-title template in the repo.

### Implementation References

- **Substitutor**: `src/domain/models/app/pages/substitute-record-vars.ts` → `substituteRecordVars`
- **Page renderer**: `src/presentation/render/resolve/data-source-contracts.ts` → re-exports it
- **Islands that delegate**: `src/presentation/islands/kanban/card-template.ts`, `src/presentation/islands/search/search-list-renderers.tsx`
- **E2E Spec**: `specs/pages/data-components/record-null-substitution.spec.ts`

### Regression Test

| Spec ID                            | Workflow                                                  | Status |
| ---------------------------------- | --------------------------------------------------------- | ------ |
| `APP-PAGES-RECORD-NULL-REGRESSION` | A deep dive names itself without printing `null` anywhere | `[x]`  |

---

## Coverage Summary

| User Story                                        | Title                    | Spec Count           | Status   |
| ------------------------------------------------- | ------------------------ | -------------------- | -------- |
| US-PAGES-DATA-COMPONENTS-RECORD-NULL-SUBSTITUTION | Record null substitution | 6                    | Complete |
| **Total**                                         |                          | **6 + 1 regression** |          |
