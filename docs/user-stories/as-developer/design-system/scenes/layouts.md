# Design System — Scenes · Layouts

> **Feature Area**: Design System — visual-regression coverage of composed layout scenes
> **Composition**: `specs/design-system/fixtures/reference-app.ts` (scene builders)
> **Seed data**: [`specs/design-system/fixtures/seed-data.ts`](../../../../../specs/design-system/fixtures/seed-data.ts) (no new datasets; reuses `users`, `navItems`, `kpis`)
> **E2E Specs**: [`specs/design-system/scenes/layouts/_contract.spec.ts`](../../../../../specs/design-system/scenes/layouts/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The layout scenes lock the rendered appearance of the surfaces that frame an
entire page rather than a single composed widget — four complete page layouts:

1. **`auth-layout`** — centered login card framed against a tinted
   `bg-background-subtle` page surface. Composes a Sovrium wordmark badge, a
   "Welcome back" heading, two scene-form affordances (email pre-filled +
   masked password), a full-width primary submit button, and a
   "Forgot password?" link. Exercises every shell role token in a single
   card (background-subtle outer / background inner / foreground /
   foreground-muted / primary / info-solid).
2. **`empty`** — dashed-border surface with a centered icon
   placeholder (Ø glyph on `bg-background-subtle`), a "No tasks yet"
   heading, body copy, and a primary CTA. Demonstrates the conventional
   empty-state affordance without introducing any new schema primitive.
3. **`error-page`** — 404 layout with a large `text-error-solid` status
   code (locks the v1 error ramp output in both modes), a "Page not found"
   heading, body explanation, and a primary "Go home" + secondary
   "Contact support" action pair.
4. **`app-shell`** — the **master composition** that brings together
   navigation, header, and main content surfaces in one shot. Reuses the
   `sidebarItem` helper for the left rail (5 nav items,
   Dashboard active via `bg-primary`), composes a top header bar (logo +
   page title + notification + user avatar), and renders the
   `kpis` dataset as a 2x2 KPI grid in a `bg-background-subtle` main
   content area. This is the "kitchen sink" scene — every shell role
   token rendered together against a fixed 768px outer frame for
   snapshot determinism.

Every scene is composed from the existing catalog primitives (`container`,
`text`, `separator`) painted with theme-aware className strings. **No new
schema primitives are introduced** (DEC-025). The scenes
reuse the `users`, `navItems`, and `kpis` datasets.

## US-DESIGN-SYSTEM-SCENES-LAYOUTS: Layout scenes render consistently against v1

**As a** schema author,
**I want to** see full-layout scenes render identically every time my
app deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on the surfaces that frame entire pages —
auth gates, empty states, error pages, and the master app shell — is
caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Layout scenes render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `separator`) and
> consume the existing `users`, `navItems`, and `kpis` datasets from
> `specs/design-system/fixtures/seed-data.ts` — no new schema primitives,
> no per-instance style props, no inlined data values.**

### Composition

Each scene gets its own dedicated page on the design-system reference app
at `/scenes/layouts/{scene-name}`. Pages are composed from `container` /
`text` / `separator` primitives only; the carrier prop is always
`props.className`. The `app-shell` scene additionally imports the
`sidebarItem` helper so the left-rail rendering stays
visually consistent across the catalog.

```typescript
// EXCERPT — see reference-app.ts for the full composition
const authLayoutPage = buildScenePage({
  category: 'layouts',
  sceneName: 'auth-layout',
  title: 'auth-layout',
  tagline: 'centered login card — branding + email/password + submit + forgot-password link.',
  scene: authLayoutScene(),
})
```

### Acceptance Criteria

| Spec ID                                                                                     | Criterion                                                                                                                                          | Status |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-SCENE-AUTH-LAYOUT-001                                                     | auth-layout scene renders v1-styled centered card with branding + email/password fields + submit + forgot-password link in light + dark            | ✅     |
| APP-DESIGN-SYSTEM-SCENE-EMPTY-STATE-001                                                     | empty-state scene renders v1-styled dashed-border surface with icon placeholder + heading + body + CTA in light + dark                             | ✅     |
| APP-DESIGN-SYSTEM-SCENE-ERROR-PAGE-001                                                      | error-page scene renders v1-styled 404 layout with `text-error-solid` status code + heading + body + primary/secondary actions in light + dark     | ✅     |
| APP-DESIGN-SYSTEM-SCENE-APP-SHELL-001                                                       | app-shell scene renders v1-styled master composition (sidebar with Dashboard active + header bar + main content with 2x2 KPI grid) in light + dark | ✅     |
| APP-DESIGN-SYSTEM-SCENE-LAYOUTS-REGRESSION                                                  | User can navigate to each `/scenes/layouts/{name}` page and see the canonical v1 rendering in both light and dark modes                            | ✅     |
| Each `APP-DESIGN-SYSTEM-SCENE-<NAME>-001` row corresponds to one                            |
| `@spec test(…)` in                                                                          |
| [`_contract.spec.ts`](../../../../../specs/design-system/scenes/layouts/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test                    |
| that produces the canonical PNG baselines.                                                  |

### Implementation References

- **Spec file**: [`specs/design-system/scenes/layouts/_contract.spec.ts`](../../../../../specs/design-system/scenes/layouts/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildScenePage`, `authLayoutScene`, `emptyStateScene`, `errorPageScene`, `appShellScene`)
- **Seed data**: [`specs/design-system/fixtures/seed-data.ts`](../../../../../specs/design-system/fixtures/seed-data.ts) (`seedData.users`, `seedData.navItems`, `seedData.kpis`)
- **Theme layer**: `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`)
- **Decision**: [DEC-025](../../../decisions.md)
- **Parent index**: [`scenes/index.md`](./index.md)
