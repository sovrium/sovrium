# Island Theming — Form Controls (Select)

> **Feature Area**: Theming - Prebuilt Island Token Consumption
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
> **E2E Specs**: `specs/design-system/component-types/form-controls/form-controls.spec.ts`

---

## Overview

The prebuilt form-control islands (represented by `select`, plus the standalone-hydrating `tabs` and `accordion`) consume the design-system v1 default token layer so each control renders fully styled with **zero theme configuration**, and author tokens flow through to the canonical chrome. The controls are drawn on shadcn/ui's anatomy: the select trigger (`SelectTrigger`, `data-slot="select-trigger"`) sits on the page surface (`bg-transparent`) and draws its edge in the input role (`border-input`, recolored by `design.colors.input`); the open list's surface is `SelectContent` (`data-slot="select-content"`, `bg-popover`), whose selected row carries the check and whose highlighted row paints the accent role (`design.colors.accent`). A toggle rests transparent and paints the muted role (`design.colors.muted`) only once pressed, and a toggle group spaces its items apart with no shared frame. The selected tab carries `text-primary` (recolored by `design.colors.primary`), and the accordion root chrome uses `border-border` (recolored by `design.colors.border`).

---

## US-THEMING-ISLANDS-FORM-CONTROLS: Form Controls Theming Guarantees

**As a** developer,
**I want to** use a `select` form control on a page and have its trigger render fully styled and themeable,
**so that** the control looks finished with zero theme config, and my author colour tokens (`input`, `accent`, `muted`, `primary`) reach the parts that paint them without per-instance styling.

### Configuration

```yaml
design:
  colors:
    input: '#dc2626'
    accent: '#16a34a'
pages:
  - name: form
    path: /
    components:
      - type: form
        fields:
          - field: tier
            control: select
            options:
              - { value: alpha, label: Alpha }
              - { value: beta, label: Beta }
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                               | Status |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-001 | The select trigger draws a field border that `design.colors.input` recolors                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-010 | The selected option shows its check and `design.colors.accent` recolors the highlighted option                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-002 | `design.colors.primary` recolors the active-tab indicator                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-003 | `design.colors.border` recolors the accordion chrome                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-004 | `design.colors.primary` recolors the slider filled-track indicator (hosted)                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-005 | `design.colors.primary` recolors the checked checkbox surface (hosted)                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-006 | `design.colors.primary` recolors the checked switch track (hosted)                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-007 | `design.colors.primary` recolors the selected radio indicator (hosted)                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-008 | A toggle group draws its items apart with no shared frame, and `design.colors.muted` recolors the pressed item (hosted) | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-009 | A zero-config toggle rests transparent and paints the muted role once pressed (hosted)                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-011 | Opening the select paints a popover-role surface around the option list                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-CONTROLS-012 | A focused text input shows one ring, its edge in the ring colour, and no offset second ring                             | ✅     |

### One focus ring on a text input (`-012`)

Reference: shadcn/ui Input, base-nova style

base-nova shows a focused input with one ring (`focus-visible:ring-3 ring-ring/50`) and turns its edge to the ring colour (`border-ring`). An input that also carries a ring offset draws a gap in the page colour and a second ring outside it. `-012` focuses an input and counts the rings its box-shadow draws: one, with the edge in the ring colour; none at rest. A search input's native clear control (the `×` the browser draws inside `type="search"`) is a browser pseudo-element whose colour no spec can read without a screenshot, so its ink is left to the recipe and not specified here.

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/form-controls/form-controls.spec.ts`
