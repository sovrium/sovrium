# Design System

> **Feature Area**: Design System — v1 visual-regression contract
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts` (V1_TOKEN_LAYER, ROLE_TOKEN_BRIDGE, NEUTRAL_FLOOR_LAYER)
> **Source of truth for defaults**: `src/presentation/design/css-var.ts` (`withVarFallback` + `TOKENS`) baked into each island
> **E2E Specs**: `specs/design-system/`
> **Architectural Decision**: [DEC-026](../../decisions.md) — prestyled-by-default islands; theme layer is override-only (supersedes Rule #3 of [DEC-025](../../decisions.md))

---

## Overview

The Sovrium design system is **the default visual treatment applied to every component**. It is not a separate library, a documentation site, or a Storybook — it is the always-present CSS token layer (V1_TOKEN_LAYER) that mints OKLCH-based color, typography, spacing, radii, and shadow tokens. Every schema-driven page inherits this layer automatically; there is no opt-in step.

The `specs/design-system/` tier locks the contract: any drift between v1 tokens (declared in `default-theme-layer.ts`) and the rendered output of catalog components must surface as a reviewable `.png` diff. This includes:

- token-value changes (a different OKLCH value for `--sv-primary`);
- compiler-emission changes (a tweak to `V1_THEME_COLOR_REGISTRATIONS`);
- catalog-island styling changes (a component that stops inheriting v1);
- new v1 token additions that the catalog ought to consume.

## Architectural rules (locked by DEC-025 + DEC-026)

These rules govern every contribution to the design-system spec tier:

1. **No new schema primitives.** A design-system surface is drawn from the component types the schema already has; a design-system spec never adds one to draw itself. (The catalogue does grow; what this rule forbids is growing it to draw a design-system surface.) A token swatch is rendered as `card` + `text`; a section header is rendered as `text element: 'h2'`; a divider is rendered as `separator`. (DEC-025 Rule #1)
2. **No per-instance style props.** Components do not get new "style" / "css" / "variant-override" props. Customization happens through `design.*` (the existing engine documented at [theming](../theming/)). (DEC-025 Rule #2)
3. **Prestyled-default islands; theming layer is override-only.** Each island ships with opinionated defaults baked in via the var-with-fallback pattern (`bg-[var(--sv-primary,oklch(0.62_0.18_265))]`). The OKLCH literal is the default; the `--sv-*` CSS variable is the override hook that `design.*` and `default-theme-layer.ts` can rebind. Use the `withVarFallback` helper + `TOKENS` catalog at [`src/presentation/design/css-var.ts`](../../../../src/presentation/design/css-var.ts) — never inline raw OKLCH outside that catalog. Layout/spacing classes (`flex h-9 px-4 py-2 gap-2`) stay raw Tailwind; only color/radius/shadow/motion go through the helper. Theming-layer extensions are an override channel only. (DEC-026 — supersedes DEC-025 Rule #3)
4. **OKLCH tokens are the source of truth.** The visual contract is asserted by `specs/design-system/foundations.spec.ts` (and `ui-kit.spec.ts`) against the tokens themselves — the emitted custom properties and the classes that read them. Appearance is locked beside them by [the committed baselines](./foundations-baselines.md), behind the snapshot gate.

## Scope

| Tier            | What it locks                                                        | User stories                           |
| --------------- | -------------------------------------------------------------------- | -------------------------------------- |
| Foundations     | the token sections, in light and in dark                             | [foundations.md](./foundations.md)     |
| Component types | the catalogued component types                                       | [component-types/](./component-types/) |
| Field types     | the catalogued field types                                           | [field-types/](./field-types/)         |
| Composed scenes | realistic scenes (forms, data, navigation, layouts) with seeded data | [scenes/](./scenes/)                   |
| UI Kit          | the prebuilt-library clusters on a single page                       | [ui-kit.md](./ui-kit.md)               |
| Consistency     | invariants that span several components; none has a story yet        | [consistency/](./consistency/)         |

## Implementation references

- **Inline token catalog + helper**: [`src/presentation/design/css-var.ts`](../../../../src/presentation/design/css-var.ts) — `withVarFallback` + `TOKENS` (source of truth for default OKLCH / radii / shadows / motion)
- **CSS layer (override-only)**: [`src/infrastructure/css/theme/default-theme-layer.ts`](../../../../src/infrastructure/css/theme/default-theme-layer.ts)
- **Compiler**: [`src/infrastructure/css/compiler.ts`](../../../../src/infrastructure/css/compiler.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../specs/design-system/fixtures/reference-app.ts)
- **Authoring convention**: `@docs/architecture/patterns/theming-architecture.md` — "Var-with-fallback authoring convention"
- **Decision (current)**: [DEC-026](../../decisions.md) — "Prestyled-by-default islands; theme layer is override-only"
- **Decision (supersedes)**: [DEC-025](../../decisions.md) — "Design System: zero new schema primitives; customization via `app.design.*` only" (Rules #1 + #2 still in force; Rule #3 superseded)
