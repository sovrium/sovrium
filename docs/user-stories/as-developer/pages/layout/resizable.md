# Resizable

> **Feature Area**: Pages - Layout
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/split-pane.ts`
> **E2E Specs**: `specs/pages/layout/resizable.spec.ts`

---

## Overview

A `resizable` splits its first two `children` into panes with a handle between them (shadcn/ui Resizable). A reader drags the handle, or moves it with the arrow keys, to give one pane more room. `orientation` sets the split: `horizontal`, the default, draws the panes side by side; `vertical` stacks them.

---

## US-PAGES-LAYOUT-RESIZABLE: Resizable Layout Component

**As a** developer,
**I want to** place resizable panes on a page, as many as the page needs, side by side or stacked,
**so that** a reader can give a list or its detail more room without leaving the page.

### Configuration

```yaml
pages:
  - name: inbox
    path: /inbox
    components:
      - type: resizable
        children:
          - { type: text, element: p, content: Orders }
          - { type: text, element: p, content: Order 1043 }
      - type: resizable
        orientation: vertical
        children:
          - { type: text, element: p, content: Customers }
          - { type: text, element: p, content: Ada Lovelace }
```

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                   | Status |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RESIZABLE-001        | Two resizables on one page carry no shared id; each panel group holds exactly its own two children, one per pane, with its own handle, and dragging one handle resizes only its own panes                                   | ✅     |
| APP-PAGES-RESIZABLE-002        | With `orientation: vertical` the first pane sits above the second and the handle between them is horizontal; dragging it down or pressing ArrowDown grows the first pane; with no `orientation` the panes stay side by side | ✅     |
| APP-PAGES-RESIZABLE-003        | Two resizables each drawn in its own popover each resize their own panes                                                                                                                                                    | ✅     |
| APP-PAGES-RESIZABLE-REGRESSION | A reader resizes two side-by-side resizables on one page, then a stacked one                                                                                                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/layout/split-pane.ts`
- **E2E Spec**: `specs/pages/layout/resizable.spec.ts`

---

## Coverage Summary

| User Story                | Title                      | Spec Count           | Status   |
| ------------------------- | -------------------------- | -------------------- | -------- |
| US-PAGES-LAYOUT-RESIZABLE | Resizable Layout Component | 3 + 1 regression     | Complete |
| **Total**                 |                            | **3 + 1 regression** |          |
