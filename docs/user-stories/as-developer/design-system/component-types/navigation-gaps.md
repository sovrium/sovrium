# Design System — Navigation component-types

> **Feature Area**: Design System — visual-regression coverage of navigation
> primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/navigation/`
> **E2E Spec**: `specs/design-system/component-types/navigation/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives;
> customization via `app.design.*` only

---

## Overview

The navigation category groups six primitives: `breadcrumb`, `context-menu`,
`dropdown-menu`, `menubar`, `navigation-menu`, and `pagination`. This story covers
`breadcrumb`, `context-menu` and `pagination`; the others are covered by the
sibling `navigation.spec.ts`.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-NAVIGATION-GAPS: navigation gap primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `breadcrumb`, `context-menu`, and `pagination`
primitives in a page and have them render fully styled with the v1 design
system,
**so that** my navigation surfaces look finished with zero theme config, and
any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### SSR vs hydrated primitives

`breadcrumb` and `pagination` are pure SSR primitives — their renderers emit
complete static markup before any hydration runs. `context-menu` draws its
`children` on the server, inside the `[data-island="context-menu"]` marker:
they are the region the menu is attached to, and once the island mounts a
right click (or a long press) over them opens the menu at the pointer. The
menu itself never appears in the snapshot, so the baseline reads the wrapper
chrome and that region: surface-layer drift on the wrapping `bg-background` /
`border-border` tokens still produces a reviewable diff.

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
navigation-gap primitive lives at `/component-types/navigation/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs
pages:
  - path: /component-types/navigation/breadcrumb
    components:
      - type: breadcrumb
        breadcrumbItems:
          - { label: Home, href: /, icon: home }
          - { label: Products, href: /products }
          - { label: Widgets, href: /products/widgets }
          - { label: Widget Pro }
        separator: '/'
  - path: /component-types/navigation/context-menu
    components:
      - type: container
        children:
          - type: context-menu
            children:
              - { type: text, element: p, content: 'Right-click here to open the context menu' }
            menuItems:
              - { label: Copy, icon: copy, shortcut: 'Ctrl+C' }
              - { label: Cut, icon: scissors, shortcut: 'Ctrl+X' }
              - { label: Paste, icon: clipboard, shortcut: 'Ctrl+V' }
              - { separator: true }
              - { label: Delete, icon: trash, variant: destructive }
  - path: /component-types/navigation/pagination
    components:
      - type: pagination
        totalPages: 10
        currentPage: 3
        siblingCount: 1
```

### Acceptance Criteria

| Spec ID                                                    | Criterion                                                                                                                                                               | Status |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-BREADCRUMB-001                 | `breadcrumb` renders the WAI-ARIA `<nav><ol>` trail with anchored segments + plain-text current page, pinned by the light and dark screenshot baselines                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CONTEXT-MENU-001               | `context-menu` wrapper and the region its children draw paint v1 surface tokens (the menu opens only on right click), pinned by the light and dark screenshot baselines | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-PAGINATION-001                 | `pagination` renders prev/next chrome, numbered links, and ellipsis collapse via `paginationPages()`, pinned by the light and dark screenshot baselines                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-CONTRACT-REGRESSION | Category rollup consolidating the three `@spec` snapshots into the canonical `@regression` baseline                                                                     | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Context Menu

Once hydrated, the context menu is drawn with shadcn/ui's anatomy: `context-menu-trigger` on the region its `children` draw — the area a right click or a long press opens it over — and `context-menu-content`, `context-menu-item` and `context-menu-separator` on the menu, which opens at the pointer. The panel draws a faint ring instead of a border, and a separator is a one-pixel rule in the border colour.

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/navigation/{breadcrumb,context-menu,pagination}.ts`
- **Renderers**:
  - `src/presentation/render/registry/navigation-components.tsx` (breadcrumb, pagination — SSR)
  - `src/presentation/render/registry/island-overlay-components.tsx` (context-menu — the server-drawn region its children render)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
