# Design System — Scenes · Forms

> **Feature Area**: Design System — visual-regression coverage of composed forms scenes
> **Composition**: `specs/design-system/fixtures/reference-app.ts` (scene builders)
> **Seed data**: [`specs/design-system/fixtures/seed-data.ts`](../../../../../specs/design-system/fixtures/seed-data.ts)
> **E2E Specs**: [`specs/design-system/scenes/forms/_contract.spec.ts`](../../../../../specs/design-system/scenes/forms/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The composed scenes lock the rendered appearance of **realistic compositions**
— many visual surfaces wired against shared seed data, the way a reader
actually sees the platform on screen — where the component-type and field-type
contracts lock isolated primitives in their default config.

The forms category covers the four scenes a typical app exposes:

1. **`contact-form`** — a public-facing single-block form (name, email, subject,
   message) with submit/cancel actions.
2. **`settings-form`** — a grouped form with three sections (profile,
   preferences, notifications) separated by dividers.
3. **`multi-step-form`** — a stepper composition (3 steps, step 2 active) with
   a step-indicator strip and back/skip/continue actions.
4. **`search-filter-form`** — a toolbar layout: search input + status filter
   pills + sort selector + active-filter summary row.

Every scene is composed from component types the schema already has
(`container`, `text`, `card`, `separator`) painted with theme-aware className
strings. **No new schema primitives are introduced** (DEC-025). Seed values
come from `seed-data.users`.

## US-DESIGN-SYSTEM-SCENES-FORMS: Forms scenes render consistently against v1

**As a** schema author,
**I want to** see composed forms scenes render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on real form layouts — labels, field stacks, step
indicators, filter pills, button hierarchies — is caught before it reaches
production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Forms scenes render exclusively via theme-aware className strings on
> the catalog primitives (`container`, `text`, `card`, `separator`) and consume
> seed data from `specs/design-system/fixtures/seed-data.ts` — no new schema
> primitives, no per-instance style props, no inlined data values.**

### Composition

Each scene gets its own dedicated page on the design-system reference app at
`/scenes/forms/{scene-name}`. Pages are composed from `container` / `text` /
`card` / `separator` primitives only; the carrier prop is always
`props.className`. Shared scene helpers (`sceneFormField`,
`sceneSubmitButton`, `sceneSelectAffordance`, etc.) factor the visual
primitives common to every forms scene into the reference-app fixture so the
four scenes stay visually consistent.

```typescript
// EXCERPT — see reference-app.ts for the full composition
const contactFormPage = buildScenePage({
  category: 'forms',
  sceneName: 'contact-form',
  title: 'contact-form',
  tagline: 'multi-field form with labels, helpers, and submit/cancel actions.',
  scene: contactFormScene(),
})
```

### Acceptance Criteria

| Spec ID                                                                                      | Criterion                                                                                                                                                                          | Status |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-SCENE-CONTACT-FORM-001                                                     | Contact-form scene renders v1-styled name input, email input, subject select, message textarea, and primary/secondary action row in light + dark                                   | ✅     |
| APP-DESIGN-SYSTEM-SCENE-SETTINGS-FORM-001                                                    | Settings-form scene renders v1-styled profile, preferences, and notifications sections separated by dividers, with grouped fields and checkbox rows in light + dark                | ✅     |
| APP-DESIGN-SYSTEM-SCENE-MULTI-STEP-FORM-001                                                  | Multi-step-form scene renders v1-styled 3-step indicator strip (complete + current + upcoming states) and an active-step form body with back/skip/continue actions in light + dark | ✅     |
| APP-DESIGN-SYSTEM-SCENE-SEARCH-FILTER-FORM-001                                               | Search-filter-form scene renders v1-styled search input with ⌘K hint, status filter pills (active + inactive), sort selector, and active-filter summary row in light + dark        | ✅     |
| APP-DESIGN-SYSTEM-SCENE-FORMS-REGRESSION                                                     | User can navigate to each `/scenes/forms/{name}` page and see the canonical v1 rendering in both light and dark modes                                                              | ✅     |
| Each `APP-DESIGN-SYSTEM-SCENE-<NAME>-001` row corresponds to one `@spec test(…)`             |
| in [`_contract.spec.ts`](../../../../../specs/design-system/scenes/forms/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                |
| produces the canonical PNG baselines.                                                        |

### Implementation References

- **Spec file**: [`specs/design-system/scenes/forms/_contract.spec.ts`](../../../../../specs/design-system/scenes/forms/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildScenePage`, `contactFormScene`, `settingsFormScene`, `multiStepFormScene`, `searchFilterFormScene`)
- **Seed data**: [`specs/design-system/fixtures/seed-data.ts`](../../../../../specs/design-system/fixtures/seed-data.ts) (`seedData.users`)
- **Theme layer**: `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`)
- **Decision**: [DEC-025](../../../decisions.md)
- **Parent index**: [`scenes/index.md`](./index.md)
