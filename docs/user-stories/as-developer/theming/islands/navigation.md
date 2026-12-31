# Island Theming — Navigation / Search

> **Feature Area**: Theming - Prebuilt Island Token Consumption
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
> **E2E Specs**: `specs/design-system/component-types/navigation/navigation.spec.ts`

---

## Overview

The prebuilt navigation / search-list island consumes the design-system v1 default token layer so the search input renders fully styled with **zero theme configuration**, and recolors its resting border when an author supplies a `border` token. The input surface uses `bg-background-raised` with a `border-border` affordance bridged to `--color-border`.

### On the shadcn/ui anatomy

Reference: shadcn/ui Menubar

The menubar is drawn with shadcn/ui's anatomy (`menubar`, `menubar-trigger`, `menubar-content`). Unlike the floating menus, shadcn's menubar keeps a border around the bar, so `design.colors.border` recolors it (`-002`). Its menu panel draws a faint ring instead of a border and keeps the `popover` role as its surface (`-005`).

### The page search on the shadcn/ui anatomy (`-009`, `-010`, `-011`)

Reference: shadcn/ui Input Group, Popover

The page-scoped `search-input` is drawn as shadcn/ui's Input Group with a results popover (`-011`). The root is named `search-input` and keeps the island marker. The field is one input group (`input-group`): a search glyph at its start (`input-group-addon`, aligned `inline-start`) and the search input itself (`input-group-control`), which keeps its `type="search"`, its name and its `aria-autocomplete`, `aria-controls` and `aria-expanded`. The results are `search-input-results`, on the popover surface with a faint ring and a shadow; each result is a `search-input-item` row that keeps the `option` role, its title and its excerpt. Enter still opens the first result and Escape still clears and closes the list.

The border is drawn by the input group, not by the input, and in the input role, as every shadcn/ui field draws it. The zero-config group draws a border in the input role and the list sits on the popover surface (`-009`), and `design.colors.input` recolours that border (`-010`).

---

## US-THEMING-ISLANDS-NAVIGATION: Navigation Theming Guarantees

**As a** developer,
**I want to** use a search-list / navigation island on a page and have its search input render fully styled and themeable,
**so that** the input looks finished with zero theme config, and my author `border` token recolors its resting border without per-instance styling.

### Configuration

```yaml
design:
  colors:
    border: '#dc2626'
pages:
  - name: posts
    path: /
    components:
      - type: list
        dataSource:
          table: posts
          mode: search
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                           | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-001 | Zero-config search input renders a non-transparent, styled surface + border                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-004 | `design.colors.border` recolors the search input resting border                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-002 | `design.colors.border` recolors the menubar chrome (hosted)                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-003 | `design.colors.popover` recolors the borderless navigation-menu dropdown panel (hosted)                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-007 | Zero-config scroll-area renders a styled, non-transparent scrollbar thumb (hosted)                                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-008 | `design.colors.border` recolors the scroll-area scrollbar thumb tone (hosted)                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-009 | Zero-config page-scoped `search-input` draws its border on the input group, in the input role, and its results list on the popover surface          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-010 | `design.colors.input` recolors the page-scoped `search-input` group border                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-005 | Opening a menubar menu paints a non-transparent themed `[role="menu"]` popup (hosted)                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-011 | The page-scoped `search-input` names its parts: an input group with a search glyph at its start, and a results list whose rows keep the option role | ✅     |

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/navigation/navigation.spec.ts`
- **E2E Spec (scroll-area)**: `specs/design-system/component-types/navigation/scroll-area.spec.ts`
- **E2E Spec (page-search)**: `specs/design-system/component-types/navigation/page-search.spec.ts`
