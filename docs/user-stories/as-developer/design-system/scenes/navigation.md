# Design System — Scenes · Navigation

> **Feature Area**: Design System — visual-regression coverage of composed navigation scenes
> **Composition**: `specs/design-system/fixtures/reference-app.ts` (scene builders)
> **Seed data**: [`specs/design-system/fixtures/seed-data.ts`](../../../../../specs/design-system/fixtures/seed-data.ts)
> **E2E Specs**: [`specs/design-system/scenes/navigation/_contract.spec.ts`](../../../../../specs/design-system/scenes/navigation/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The navigation scenes consume the `navItems` seed dataset (5 stable label +
href + icon entries) to lock the rendered appearance of the four nav-chrome
patterns a real app relies on:

1. **`sidebar-app`** — vertical nav rail with branding header (Sovrium
   wordmark + workspace name), 5 nav items (Dashboard active, painted with
   the `bg-primary` role token), and a user footer (avatar circle + name +
   email).
2. **`header-with-search`** — top app-bar layout with logo cluster,
   horizontal nav (first item active via an underline border-accent),
   centered search input, and a trailing actions cluster (notification +
   user avatar).
3. **`breadcrumb-deep`** — 5-level breadcrumb trail (Home › Workspace ›
   Tables › Tasks › Task #t01) with chevron separators. Final crumb uses
   the foreground role token to indicate "current location".
4. **`tab-navigation`** — five tabs (Overview active) with mixed badge
   tones (primary / info / warning counters) demonstrating the
   underline-active pattern plus badge composition against v1 role tokens.

Every scene is composed from component types the schema already has (`container`,
`text`, `separator`) painted with theme-aware className strings. **No new
schema primitives are introduced** (DEC-025). The `navItems` dataset is
stable and shared with the layout scenes (no mutation across runs).

## US-DESIGN-SYSTEM-SCENES-NAVIGATION: Navigation scenes render consistently against v1

**As a** schema author,
**I want to** see navigation-shell scenes render identically every time my
app deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on real navigation chrome — sidebars with
active items, top app-bars with search, deep breadcrumb trails, tab bars
with counter badges — is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Navigation scenes render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `separator`) and
> consume the `navItems` dataset from `specs/design-system/fixtures/seed-data.ts`
> — no new schema primitives, no per-instance style props, no inlined
> data values.**

### Composition

Each scene gets its own dedicated page on the design-system reference app
at `/scenes/navigation/{scene-name}`. Pages are composed from `container`
/ `text` / `separator` primitives only; the carrier prop is always
`props.className`. Sidebar items, header links, breadcrumb segments, tab
items, and badge pills are factored as small helper functions in
`reference-app.ts` so the four scenes stay visually consistent.

```typescript
// EXCERPT — see reference-app.ts for the full composition
const sidebarAppPage = buildScenePage({
  category: 'navigation',
  sceneName: 'sidebar-app',
  title: 'sidebar-app',
  tagline: 'vertical sidebar — branding + 5 nav items (Dashboard active) + user footer.',
  scene: sidebarAppScene(),
})
```

### Acceptance Criteria

| Spec ID                                                                                        | Criterion                                                                                                                                       | Status |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-SCENE-SIDEBAR-APP-001                                                        | sidebar-app scene renders v1-styled vertical rail with branding + 5 nav items (Dashboard active via `bg-primary`) + user footer in light + dark | ✅     |
| APP-DESIGN-SYSTEM-SCENE-HEADER-WITH-SEARCH-001                                                 | header-with-search scene renders v1-styled top app-bar with logo + horizontal nav + search input + user actions in light + dark                 | ✅     |
| APP-DESIGN-SYSTEM-SCENE-BREADCRUMB-DEEP-001                                                    | breadcrumb-deep scene renders v1-styled 5-level trail with chevron separators (final crumb foreground role token) in light + dark               | ✅     |
| APP-DESIGN-SYSTEM-SCENE-TAB-NAVIGATION-001                                                     | tab-navigation scene renders v1-styled 5 tabs with mixed badges (primary/info/warning tones, Overview active via underline) in light + dark     | ✅     |
| APP-DESIGN-SYSTEM-SCENE-NAVIGATION-REGRESSION                                                  | User can navigate to each `/scenes/navigation/{name}` page and see the canonical v1 rendering in both light and dark modes                      | ✅     |
| Each `APP-DESIGN-SYSTEM-SCENE-<NAME>-001` row corresponds to one                               |
| `@spec test(…)` in                                                                             |
| [`_contract.spec.ts`](../../../../../specs/design-system/scenes/navigation/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test                       |
| that produces the canonical PNG baselines.                                                     |

### Implementation References

- **Spec file**: [`specs/design-system/scenes/navigation/_contract.spec.ts`](../../../../../specs/design-system/scenes/navigation/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildScenePage`, `sidebarAppScene`, `headerWithSearchScene`, `breadcrumbDeepScene`, `tabNavigationScene`)
- **Seed data**: [`specs/design-system/fixtures/seed-data.ts`](../../../../../specs/design-system/fixtures/seed-data.ts) (`seedData.navItems`)
- **Theme layer**: `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`)
- **Decision**: [DEC-025](../../../decisions.md)
- **Parent index**: [`scenes/index.md`](./index.md)
