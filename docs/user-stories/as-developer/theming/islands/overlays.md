# Island Theming — Overlays (Dialog)

> **Feature Area**: Theming - Prebuilt Island Token Consumption
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
> **E2E Specs**: `specs/design-system/component-types/overlays/overlays.spec.ts`

---

## Overview

The prebuilt overlay islands (represented by `alert-dialog`) consume the design-system v1 default token layer so a global theme recolors dialog confirm buttons — including the `destructive` → `error-solid` alias — and a per-instance `className` wins via `cn()` (tailwind-merge) on the dialog popup wrapper. The default confirm button uses `bg-primary`; the destructive confirm button uses `bg-error-solid` aliased from `destructive`.

### On the shadcn/ui anatomy

Reference: shadcn/ui Dialog, Alert Dialog, Sheet, Popover, Hover Card, Tooltip, Dropdown Menu, Context Menu

The overlays follow shadcn/ui's base-nova anatomy. Each part carries shadcn's `data-slot` name beside its `data-*` names, its role and its accessible name.

For theming, that anatomy decides where the `border` role lands. The floating surfaces — the dialog and alert-dialog content, the popover, the hover card, and the dropdown and context menus — draw a faint ring around their edge and **no border**, so `design.colors.border` does not reach their edge. Each surface paints the `popover` role as its background, and an author recolors it with `design.colors.popover`. The `border` role reaches the parts that draw one:

- the top divider of the dialog and alert-dialog footer, the band that holds their actions;
- the separator rows of the dropdown and context menus;
- the inner edge of a sheet (its left edge when it slides in from the right), whose header draws no divider beneath it.

A colour read alone proves nothing about a border: every element resolves its border colour whether or not it draws one. A criterion about a border therefore also proves the border is drawn, and a criterion about a separator reads the separator's own background.

An alert dialog's destructive intent reads from its destructive action button alone (`-003`); the popup draws no tinted edge.

### How a context menu opens

A context menu is attached to a region rather than to a button: its `children` render in place, as the area shadcn/ui names `context-menu-trigger`, and a right click — or a long press on a touch screen — anywhere over them opens the menu at the pointer. A left click on them opens nothing, and Escape closes the menu. The criteria that read the context-menu surfaces open it that way (`-009`, `-010`), and `-013` pins the opening itself.

---

## US-THEMING-ISLANDS-OVERLAYS: Overlays Theming Guarantees

**As a** developer,
**I want to** use `alert-dialog` overlays on a page and have their confirm buttons recolor from theme tokens while still honoring per-instance overrides,
**so that** dialogs look finished and on-brand with zero per-dialog styling, and a one-off `className` can still win when I need a pixel-perfect override.

### Configuration

```yaml
design:
  colors:
    primary: '#16a34a'
    destructive: '#dc2626'
pages:
  - name: home
    path: /
    components:
      - type: alert-dialog
        props:
          title: Save changes?
          confirmLabel: Save
      - type: alert-dialog
        props:
          title: Override demo
          confirmLabel: OK
          className: p-12
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                               | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-003 | `design.colors.primary` + `destructive` recolor the dialog confirm buttons (the destructive confirm as its ink, base-nova's tint)       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-002 | A per-instance `className` wins via `cn()` on the dialog popup wrapper (tailwind-merge)                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-004 | `design.colors.popover` recolors the popover popup surface, which draws a ring and no border (hosted)                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-005 | `design.colors.border` recolors the sheet's inner edge, and its header draws no divider (hosted)                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-006 | `design.colors.border` recolors the dropdown-menu separator, and the popup draws no border (hosted)                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-001 | Zero-config tooltip renders a styled floating popup (hosted)                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-007 | Zero-config hover-card renders a styled, non-transparent floating popup (standalone)                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-008 | `design.colors.popover` recolors the hover-card popup surface (standalone)                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-009 | Zero-config context-menu renders a styled, non-transparent menu popup (standalone)                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-010 | `design.colors.border` recolors the context-menu separator (standalone)                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-011 | `design.colors.popover` recolors the OPEN plain-`dialog` popup surface (`role="dialog"`, opens by default)                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-012 | `design.colors.border` recolors the top divider of the alert-dialog footer that holds its actions                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-013 | A context menu renders its children in place, ignores a left click on them, opens at the pointer on a right click, and closes on Escape | ✅     |

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/overlays/overlays.spec.ts`
- **E2E Spec (hover-card)**: `specs/design-system/component-types/overlays/hover-card.spec.ts`
- **E2E Spec (context-menu)**: `specs/design-system/component-types/overlays/context-menu.spec.ts`
