# Design System — `drawer`

> **Feature Area**: Design System — the overlay primitive that rises from the bottom edge and is dragged down to dismiss
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
> **E2E Spec**: `specs/design-system/component-types/overlays/drawer.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Drawer

---

## Overview

shadcn/ui has two panels that slide in. Its **Sheet** comes in from an edge and keeps the page visible behind it; its **Drawer** rises from the bottom, carries a drag handle, can stop at snap points and is dismissed by swiping it down — the panel a phone user expects for a filter set, a share menu or a quick form. In Sovrium the side panel is `sheet`, and `drawer` is the bottom drawer.

A side-panel key on a `drawer` (`drawerSide`, `drawerSize`, `dataSource`, `recordFields`, `canEdit`, `actions`, `role`, `related`, `navigation`, `id`) is refused naming `sheet`; the message for `drawerSide` also tells an author who wants a bottom sheet to keep the `drawer` literal and write `side: bottom`.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-OVERLAYS-DRAWER: a panel that rises from the bottom

**As a** schema author,
**I want to** open a panel from the bottom edge of the screen that a reader drags to the height they need and swipes down to dismiss,
**so that** a phone user reaches filters, share options or a short form with the gesture they already know, without leaving the page.

### Opened the way a dialog is

A drawer is opened by a trigger naming its `props.id`, as `dialog` is (`interactions.click.modal`); it has no top-level `id` and no action of its own. It opens as a modal dialog anchored to the bottom edge, named by `title` and described by `description`, both rendered in the drawer header ($t: keys accepted) (`-001`). `side: top` anchors it to the top edge instead (`-004`). `modal: false` keeps the page behind it usable while it is open (`-006`); `modal` defaults to `true`.

### Dragged, snapped, dismissed

`handle` (default `true`) draws the drag handle. Dragging the drawer down past its threshold dismisses it, and focus returns to the trigger (`-002`); `swipeToDismiss: false` turns the gesture off while Escape still closes (`-003`). `snapPoints` lists the heights it rests at, as fractions of the viewport from 0 to 1 in ascending order: the drawer opens at the first and a drag upward reaches the next (`-005`). A list out of order or outside 0–1 is refused at validation, naming `snapPoints` (`-007`). Nesting a drawer in a drawer needs no key.

### Configuration

A fragment of a page's `components`.

```
- type: button
  props:
    id: open-filters
    label: Filters
    interactions:
      click:
        modal: filters-drawer
- type: drawer
  props:
    id: filters-drawer
  title: Filter listings
  description: Narrow the listings by district and price.
  snapPoints: [0.4, 1]
  children:
    - type: select
      props:
        id: district
        label: District
      options:
        - { value: centre, label: Centre }
        - { value: riverside, label: Riverside }
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                  | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DRAWER-001        | A trigger naming the drawer's id opens it as a modal dialog against the bottom edge, named by `title` and described by `description`       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DRAWER-002        | Dragging the drawer down by its handle dismisses it, and focus returns to the trigger                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DRAWER-003        | With `swipeToDismiss: false` the same drag leaves the drawer open, and Escape still closes it                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DRAWER-004        | `side: top` anchors the drawer to the top edge of the viewport                                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DRAWER-005        | With `snapPoints: [0.4, 1]` the drawer opens at the first snap point, 40 % of the viewport height, and reaches full height when dragged up | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DRAWER-006        | With `modal: false` a control on the page behind stays usable while the drawer is open                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DRAWER-007        | `snapPoints` out of ascending order or outside 0–1 is refused at validation, and the message names `snapPoints`                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DRAWER-REGRESSION | A phone user opens the listing filters from the bottom, drags them to full height, swipes them away, and lands back on the Filters button  | ✅     |

### Implementation Notes

- **Base UI, no vaul.** The drawer is built on Base UI's Dialog plus a gesture hook.
- **Gestures are driven with the mouse** in the criteria (`page.mouse` down, move, up on the handle), the same pointer events a touch drag produces; every assertion is a role, a focus or a box. The handle is the one part addressed by name, as `data-slot="drawer-handle"` — the attribute shadcn's anatomy names its parts with, added beside the existing `data-*` contract, never instead of it.
- **`design.components.drawer`** stays a valid key and styles the bottom drawer.

### Implementation References

- **Related**: the side panel, now `sheet` ([overlays stories](../../../pages/overlays.md)); [`dialog`](../overlays-gaps.md), whose trigger pattern this type reuses
