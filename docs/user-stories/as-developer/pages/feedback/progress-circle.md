# Circular Progress

> **Feature Area**: Pages - Feedback Components
> **Schema**: The `progress` type with `progressVariant: 'circle'`
> **E2E Specs**: `specs/pages/feedback/`

---

## Overview

The circular progress component is a variant of the `progress` type that renders as a circular (ring) indicator instead of a horizontal bar. It is activated by setting `progressVariant: 'circle'` on a standard progress component. An optional centered label displays the current percentage value inside the ring.

### Component Types Covered

| Component         | Schema Type                              | Purpose                                                   |
| ----------------- | ---------------------------------------- | --------------------------------------------------------- |
| Circular Progress | `progress` + `progressVariant: 'circle'` | Ring-shaped progress indicator with optional center label |

---

## US-PAGES-FEEDBACK-PROGRESS-CIRCLE: Circular Progress Display

**As a** developer,
**I want to** add a circular progress indicator to a page,
**so that** users can visualize completion or loading status in a compact ring format with an optional percentage label in the center.

### Configuration

```yaml
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: progress
        props:
          id: upload-progress
          aria-label: Upload progress
        progressVariant: circle
        progressValue: 75
        progressMax: 100
        showLabel: true
        size: lg

      - type: progress
        props:
          id: sync-progress
        progressVariant: circle
        progressValue: 30
        progressMax: 100
        showLabel: false
        size: default
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                        | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PROGRESSCIRCLE-001 | `progressVariant: 'circle'` renders circular progress                                                                                                            | ✅     |
| APP-PAGES-PROGRESSCIRCLE-002 | `showLabel` displays percentage in center                                                                                                                        | ✅     |
| APP-PAGES-PROGRESSCIRCLE-003 | The ring names its root `progress`, the element carrying the `progressbar` role, and its centred percentage `progress-value`, as shadcn/ui names the bar's parts | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#progress`

---

## Regression Tests

| Spec ID                               | Workflow                             | Status |
| ------------------------------------- | ------------------------------------ | ------ |
| `APP-PAGES-PROGRESSCIRCLE-REGRESSION` | Circular progress renders with label | `[ ]`  |

---

## Coverage Summary

| User Story                        | Title                     | Spec Count           | Status   |
| --------------------------------- | ------------------------- | -------------------- | -------- |
| US-PAGES-FEEDBACK-PROGRESS-CIRCLE | Circular Progress Display | 3                    | Complete |
| **Total**                         |                           | **3 + 1 regression** |          |
