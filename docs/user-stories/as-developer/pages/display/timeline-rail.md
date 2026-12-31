# Timeline Rail

> **Feature Area**: Pages - Display Components
> **Schema**: `src/domain/models/app/pages/components/component-types/display/timeline/schema.ts`
> **E2E Specs**: `specs/pages/display/timeline-rail.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A `timeline` with `children` and no `dataSource` is the structural rail: the authored events stacked top to bottom beside a vertical line, each marked by a dot on that line. The record-bound shape (with a `dataSource`) is the Gantt, covered by the data-timeline stories.

---

## US-PAGES-DISPLAY-TIMELINE-RAIL: Timeline Rail

**As a** developer writing a page that tells a sequence of events,
**I want to** list the events as the children of a `timeline` and have each one marked on the rail,
**so that** a reader sees where one event ends and the next begins without my drawing the markers by hand.

### Configuration

```yaml
pages:
  - name: home
    path: /
    components:
      - type: timeline
        children:
          - { type: text, element: h3, content: Kickoff }
          - { type: text, element: h3, content: Beta }
          - { type: text, element: h3, content: Launch }
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                             | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-TIMELINE-RAIL-001 | Draw one painted marker on the rail level with each authored child                                                                                                    | ✅     |
| APP-PAGES-TIMELINE-RAIL-002 | Keep each authored child as written — its element, words and test id — in the order the author wrote them                                                             | ✅     |
| APP-PAGES-TIMELINE-RAIL-003 | Name the rail's parts as shadcn/ui's anatomy does — the timeline as a list named by its label, each event an item of it with its marker and the connector to the next | ✅     |
| APP-PAGES-TIMELINE-RAIL-004 | Draw each marker as a dot in the primary colour, ringed by the page background, and each connector as a hairline in the border colour                                 | ✅     |

### Implementation Notes

- **One marker per authored child ([DEC-469](../../../decisions.md)).**
- **The spec reads geometry, not pixels.** The marker is found as a decoration of the rail (`aria-hidden`, like the line) and checked by position — on the line, level with its own event — and by paint. A marker stacked at the top, a zero-size element or a transparent one cannot pass.
- **The children stay the author's.** A marker may need a wrapper to sit beside its event, but the child's own element, words and test id are what the author wrote.

### On the shadcn/ui anatomy

shadcn/ui ships no Timeline, so there is no counterpart to copy: the rail is drawn in shadcn/ui's vocabulary — its colour roles and the `data-slot` naming — and each part is named on `data-slot` (`-003`):

- `timeline` on the root, an ordered list. It keeps the `aria-label` an author gives it, so a reader hears the plan's name and how many events it holds;
- `timeline-item` on each event, a list item wrapping the authored child;
- `timeline-marker` on the dot beside each event;
- `timeline-connector` on the hairline from one event's marker to the next.

Each marker is an 8-pixel dot in the primary colour, set off from the connector by a 4-pixel ring in the page background, and the connectors are 1-pixel lines in the border colour, one per event, so the line runs from the first marker to the last (`-004`).

The markers and connectors are decorations, hidden from assistive technology.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/timeline/schema.ts`
- **Renderer**: `src/presentation/render/registry/structural-components.tsx` → the `timeline` entry (the branch without a `dataSource`)
- **E2E Spec**: `specs/pages/display/timeline-rail.spec.ts`

## Regression Tests

| Spec ID                              | Workflow                                                     | Status |
| ------------------------------------ | ------------------------------------------------------------ | ------ |
| `APP-PAGES-TIMELINE-RAIL-REGRESSION` | A reader follows a launch plan event by event along the rail | `[x]`  |

---

## Coverage Summary

| User Story                     | Title         | Spec Count       | Status   |
| ------------------------------ | ------------- | ---------------- | -------- |
| US-PAGES-DISPLAY-TIMELINE-RAIL | Timeline Rail | 4 + 1 regression | Complete |
