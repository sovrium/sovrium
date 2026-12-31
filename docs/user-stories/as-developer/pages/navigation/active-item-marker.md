# Active Item Marker

> **Feature Area**: Pages - Navigation
> **E2E Specs**: `specs/pages/navigation/active-item-marker.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/component-types/modules/active.ts` (`ActiveWhenSchema`, `activeFields`)

---

## Overview

Every other conditional of the page schema decides whether an element **exists**: `visibility.condition` and `visibility.capability` SSR-exclude it, `when` and `roles` CSS-hide it, `visibility.record` omits it from a row.

A period selector needs none of those. All three of its presets are always present — they **are** the choice. What varies is one **attribute** on one of them: `aria-current="page"`, plus the class that makes it look selected.

---

## US-PAGES-NAVIGATION-ACTIVE-ITEM-MARKER: Active item marker

**As a** developer,
**I want to** mark which item of a set is the current one,
**so that** a period rail, a tab strip or a nav can say which choice is selected without duplicating every item.

### Configuration

```yaml
components:
  - type: link
    content: 7 days
    props:
      href: '?period=7d'
      className: 'text-muted-foreground rounded px-2.5 py-1 text-xs'
    activeWhen:
      value: $window.id
      equals: 7d
    activeProps:
      aria-current: page
      className: 'bg-card text-foreground rounded px-2.5 py-1 text-xs font-medium'
```

`activeProps` is **merged over** `props`, key by key, last wins. So an attribute appears only on the current item, and a `className` declared in both is **swapped** rather than concatenated — which is what a selected style usually wants and what a rail written by hand already does.

### Why not a visibility gate

Spelling this with `visibility.condition` means **six** links to render three: an active-styled one and an inactive-styled one per preset, each pair duplicating an href and a label so the two halves can drift apart.

### Why a value comparison and not URL matching

A link is not marked current by matching its `href` against the request URL, for two reasons:

1. **It needs a match mode.** A period rail differs only in its query string; a sidebar must stay current across a whole subtree. Exact, path-only and prefix are each wrong for one of them.
2. **It needs the request URL** plumbed into a render pass that does not otherwise have it.

A value comparison needs neither. By the time this is evaluated the substitution passes have run, so `$window.id`, `$query.<name>`, `$param.<name>` and `$app.<name>` are all literals — and the same key expresses "the selected period", "the open tab" and "the current section" without knowing anything about URLs.

### At most one comparison

String equality, not the condition vocabulary. `ConditionOperatorsSchema` is the render-time predicate over a **record** field and `FilterOperatorSchema` is the DB-query one; neither subject is present here, and admitting `in` or `contains` would let two items of a set both claim to be current — an `aria-current` violation rather than a design choice.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                  | Status |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ACTIVE-MARKER-001 | Exactly the current preset carries the marker                                                                              | ✅     |
| APP-PAGES-ACTIVE-MARKER-002 | The marker MOVES when the window changes                                                                                   | ✅     |
| APP-PAGES-ACTIVE-MARKER-003 | activeProps MERGE over props, swapping a declared className                                                                | ✅     |
| APP-PAGES-ACTIVE-MARKER-004 | The two keys are refused apart, and a two-literal comparison is refused                                                    | ✅     |
| APP-PAGES-ACTIVE-MARKER-005 | A component template placed with `vars` marks its root as current when its `activeWhen` reads a template variable          | ✅     |
| APP-PAGES-ACTIVE-MARKER-006 | A shared nav placed with `vars` marks exactly the nested item its placement names, and its `activeProps` take the vars too | ✅     |

### Implementation Notes

- **`-004` is three decode-time refusals.**
- **`-001` asserts both halves.** With the feature inert the marker is absent everywhere, so the absence half alone would pass for the wrong reason.
- **`-002` is the assertion that cannot pass by accident**: the marker must move when the window changes, which no static markup can fake.
- **A template's vars reach the marker (`-005`, `-006`).** A shared nav is a component template placed with `component:` and `vars`, and each placement says which item is current (`vars: { current: pricing }`). The vars are substituted into `activeWhen` and `activeProps` like into `props`, before the comparison runs — so `$current` is a literal by then, exactly as `$window.id` is.
- **`link` only.** The keys are declared on the component that renders them, so no other component carries a pair of keys it would ignore.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/modules/active.ts`
- **Consumer**: `src/domain/models/app/pages/components/component-types/interactive/link.ts` → `linkFields`
- **Decode rule**: `src/domain/models/app/pages/page-binding-validation.ts` → family 9
- **E2E Spec**: `specs/pages/navigation/active-item-marker.spec.ts`

### Regression Test

| Spec ID                              | Workflow                                                                              | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-ACTIVE-MARKER-REGRESSION` | A period rail marks exactly its current preset, moves the marker, and swaps the class | `[ ]`  |

---

## Coverage Summary

| User Story                             | Title              | Spec Count | Status   |
| -------------------------------------- | ------------------ | ---------- | -------- |
| US-PAGES-NAVIGATION-ACTIVE-ITEM-MARKER | Active item marker | 6          | Complete |
| **Total**                              |                    | **6**      |          |
