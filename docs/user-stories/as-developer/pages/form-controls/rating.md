# Rating

> **Feature Area**: Pages - Form Control Components
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/rating.ts`
> **E2E Specs**: `specs/pages/form-controls/rating.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

One `rating` type is both the reading and the input. It reads `field` from the bound record, is named "3 of 5" for assistive technology, takes whole stars as an input, and rounds a read-only average to half stars only when `allowHalf` is set.

---

## US-PAGES-FORM-CONTROLS-RATING: Rating

**As a** developer collecting or showing ratings,
**I want to** draw a rating field as stars — read-only on a record, an input inside a form,
**so that** a reader sees a score at a glance and gives one with a pointer or the arrow keys.

### Configuration

```yaml
pages:
  - name: review
    path: /reviews/:id
    components:
      - type: rating
        field: score
        max: 5
        size: md
        readOnly: true
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                         | Status |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RATING-001 | Draw a record’s rating read-only, named by its value out of the maximum                                                                                                           | ✅     |
| APP-PAGES-RATING-002 | Draw only the ratings of the records a view keeps                                                                                                                                 | ✅     |
| APP-PAGES-RATING-003 | Submit the star picked in a form as a whole number the record keeps                                                                                                               | ✅     |
| APP-PAGES-RATING-004 | Move the selected star with the arrow keys inside its radio group                                                                                                                 | ✅     |
| APP-PAGES-RATING-005 | Draw the stars at the size each rating declares — small, medium or large — and medium when it declares none                                                                       | ✅     |
| APP-PAGES-RATING-006 | Round an average to the nearest half star only on a read-only rating that allows halves; an input stays whole stars                                                               | ✅     |
| APP-PAGES-RATING-007 | Name the rating and each of its stars as their parts, each star stating whether it is on, off or half, an earned star in the primary colour and an unearned one visibly muted     | ✅     |
| APP-PAGES-RATING-008 | Draw every star as a star icon, and repaint a rating input that sits in no form as the reader picks with a pointer or the arrow keys, the picked stars and those before it earned | ✅     |

### On the shadcn/ui anatomy

Reference: no shadcn counterpart (shadcn/ui ships no rating; the parts follow its naming)

`rating` keeps its roles — one image named "4 of 5" when it reads, one radio group of native radios when it writes — and names its parts the way shadcn/ui names a component's parts (`-007`). The row is named `rating`, and each star is a `rating-item` that states `data-state="on"`, `"off"` or `"half"`. An earned star is drawn in the primary colour, filled; an unearned one in the muted foreground at reduced strength, so the shape of the scale stays visible instead of fading into the border. A star that holds keyboard focus inside the input draws the focus ring. The sizes are small, medium (the default) and large.

### A rating input outside a form

A `rating` declaring `readOnly: false` is an input wherever it sits, not only inside a form (`-008`). On a page bound to one record, it is drawn as native radios over its stars, and picking a star — a click, or an arrow key inside the group — repaints them at once: the picked star and every star before it look earned, the rest unearned. Every star of every rating, reading or input, is drawn as a star icon rather than a text character, earned stars filled in the primary colour and unearned ones left as a muted outline.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/rating.ts`
- **E2E Spec**: `specs/pages/form-controls/rating.spec.ts`

## Regression Tests

| Spec ID                       | Workflow                                                             | Status |
| ----------------------------- | -------------------------------------------------------------------- | ------ |
| `APP-PAGES-RATING-REGRESSION` | A reader rates a supplier and sees the ratings read back on the list | `[x]`  |

---

## Coverage Summary

| User Story                    | Title  | Spec Count       | Status   |
| ----------------------------- | ------ | ---------------- | -------- |
| US-PAGES-FORM-CONTROLS-RATING | Rating | 8 + 1 regression | Complete |
