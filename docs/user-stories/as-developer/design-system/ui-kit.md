# Design System — UI Kit Catalog

> **Feature Area**: Design System — v1 prebuilt component library catalog
> **Schema**: `src/presentation/islands/*-island.tsx` (the kit) + `src/infrastructure/css/theme/default-theme-layer.ts` (the tokens it inherits)
> **E2E Specs**: `specs/design-system/ui-kit.spec.ts`
> **Decision**: [DEC-025](../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The UI Kit is **the prebuilt component library that ships with every Sovrium app** — the inputs, selects, toggles, overlays, data displays, navigation surfaces, and feedback widgets a schema author can compose without writing any presentation-layer code. The kit is a contract distinct from foundation tokens: tokens test "do colors and spacing render correctly"; the UI Kit tests "do the kit's prebuilt surfaces exist and look right as a whole".

The `/ui-kit` reference page mounts every cluster of the prebuilt library against the canonical v1 defaults (no `app.design` override). Any drift between the kit's expected appearance and what the runtime serves must surface as a reviewable `.png` diff on one of the cluster snapshots. Per-family theming contracts (Q1 ISLAND-DEFAULTS, Q2 ISLAND-RETHEME, etc.) continue to live in `specs/design-system/component-types/{family}/*.spec.ts` and are NOT duplicated here.

---

## US-DESIGN-SYSTEM-UI-KIT: The prebuilt component library exists and looks right against canonical v1 defaults

**As a** schema author,
**I want to** see every prebuilt UI Kit cluster (buttons, inputs, selects, toggles, numeric, date, overlays, disclosure, feedback, data, layout, forms, navigation, typography-in-chrome) rendered on a single page against canonical v1 defaults,
**so that** any change to a kit component, a v1 token, or the CSS compilation pipeline that breaks the kit's visual contract is caught before it reaches production.

### Why this is a separate contract from foundations

Foundations test the TOKEN layer in isolation: a swatch grid for colors, a font-family demo for typography, a spacing bar chart, etc. The UI Kit catalog tests the COMPOSITION layer: the actual prebuilt surfaces (a button, a dialog, a table) painted with v1 tokens. Both contracts can drift independently — a token change might break the kit even if the swatch grid still renders; a kit-component change might break the surface even if the tokens are unchanged. The two pages anchor the two contracts.

### Source-of-truth acceptance criterion

> **The `/ui-kit` page rendered against the canonical v1 defaults (no `app.design` override) is the source of truth for the UI Kit visual contract. Every cluster's PNG baseline in `specs/design-system/__snapshots__/ui-kit.spec.ts-snapshots/` locks the kit's canonical appearance — any change to a prebuilt component, a v1 token, or the CSS compilation pipeline that drifts the rendered output must surface as a `.png` diff.**

### Configuration

The UI Kit reference app lives in [`specs/design-system/fixtures/reference-app.ts`](../../../../specs/design-system/fixtures/reference-app.ts) as the `uiKitReferenceApp` export. It mounts a single `/ui-kit` page with one cluster per APP-DESIGN-SYSTEM-UI-KIT-NNN spec ID. The page is composed from existing schema primitives (`container`, `text`, `card`, `separator`, `grid`) painted via `props.className` — no new schema concepts (DEC-025).

```typescript
// EXCERPT — see reference-app.ts for the full composition
export const uiKitReferenceApp = {
  name: 'design-system-ui-kit',
  // NO app.design override — canonical v1 defaults
  pages: [
    {
      name: 'ui-kit',
      path: '/ui-kit',
      components: [
        // 14 clusters, each carrying a `data-testid="ui-kit-{cluster}"`
        // (overlays + data clusters also emit per-component sub-testids).
      ],
    },
  ],
}
```

### Acceptance Criteria

| Spec ID                                                                                                                                                                                                                                                                                                                                                    | Criterion                                                                                                                                            | Status |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-UI-KIT-001                                                                                                                                                                                                                                                                                                                               | Buttons cluster renders the primary/secondary/ghost variants × sm/base/lg sizes plus disabled + loading states in light + dark                       | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-002                                                                                                                                                                                                                                                                                                                               | Inputs cluster renders text/email/number/password/search variants plus default/error/disabled/readonly states in light + dark                        | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-003                                                                                                                                                                                                                                                                                                                               | Selects cluster renders the closed-state select trigger, searchable-select trigger, and plain-select trigger in light + dark                         | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-004                                                                                                                                                                                                                                                                                                                               | Toggles cluster renders checkbox states (unchecked/checked/indeterminate/disabled) + radio group + switch on/off + toggle + toggle-group             | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-005                                                                                                                                                                                                                                                                                                                               | Numeric cluster renders the single slider, range slider, and number-input with stepper buttons in light + dark                                       | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-006                                                                                                                                                                                                                                                                                                                               | Date cluster renders the closed-state date picker triggers (start + end) in light + dark                                                             | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-007                                                                                                                                                                                                                                                                                                                               | Overlays cluster renders dialog + alert-dialog + drawer + popover + tooltip + menu surfaces as separate sub-containers in light + dark               | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-008                                                                                                                                                                                                                                                                                                                               | Disclosure cluster renders the tabs (3 tabs, "Activity" active) and accordion (3 items, item 2 expanded) surfaces in light + dark                    | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-009                                                                                                                                                                                                                                                                                                                               | Feedback cluster renders the 5-variant badge row + 4 alert variants (info/success/warning/error) + skeleton + presence + comment-count               | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-010                                                                                                                                                                                                                                                                                                                               | Data displays cluster renders table (header + 3 rows + 1 selected) + kanban (2 cols × 2 cards) + simple-bar chart as sub-containers                  | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-011                                                                                                                                                                                                                                                                                                                               | Layout cluster renders card + divider + 3×2 grid + max-width container with vertical scroll-area in light + dark                                     | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-012                                                                                                                                                                                                                                                                                                                               | Forms cluster renders auth-form (sign-in) + crud-form (3 fields with Cancel/Create footer) + file-upload (dashed dropzone + file row)                | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-013                                                                                                                                                                                                                                                                                                                               | Navigation cluster renders search-list + page-scoped search-input (header input with ⌘K hint) + nav-menu (3 items, Dashboard active) in light + dark | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-014                                                                                                                                                                                                                                                                                                                               | Typography-in-chrome cluster renders h1/h2/h3 hierarchy + paragraph + inline code + code block + Source Serif blockquote + ul + ol                   | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-015                                                                                                                                                                                                                                                                                                                               | UI Kit page renders end-to-end as a single scrollable document: all 14 clusters compose without cross-cluster visual interference                    | ✅     |
| APP-DESIGN-SYSTEM-UI-KIT-REGRESSION                                                                                                                                                                                                                                                                                                                        | User can navigate to `/ui-kit` and see every cluster rendered against canonical v1 (no theme override) in both light and dark modes                  | ✅     |
| Each `APP-DESIGN-SYSTEM-UI-KIT-NNN` row corresponds to one `@spec` test in `specs/design-system/ui-kit.spec.ts`. The `-REGRESSION` row corresponds to the consolidated `@regression` test that produces the canonical PNG baselines (12 cluster baselines × 2 modes + 6 overlay sub-snapshots × 2 modes + 3 data sub-snapshots × 2 modes = 42 PNGs total). |

### Relationship to the per-family theming specs

Sovrium has two design-system spec axes:

1. **The UI Kit catalog (this story)** — single-page contract across the whole prebuilt library. Tests "the kit exists and looks right on one page." Baselines lock the kit's overall composition.
2. **The per-family contracts** in `specs/design-system/component-types/{family}/{form-controls,overlays,data,…}/*.spec.ts` — per-component contracts that test specific theming guarantees (Q1 ISLAND-DEFAULTS: zero-config renders a non-transparent control; Q2 ISLAND-RETHEME: `design.colors.primary` recolors the canonical primary role; etc.). Baselines lock per-component appearance and behavior.

The two axes are complementary and intentionally redundant in their coverage. The UI Kit catalog is the fastest signal that the kit's overall look has drifted; the per-family contracts are the focused signal that a specific theming guarantee has broken.

### Implementation References

- **Spec file**: [`specs/design-system/ui-kit.spec.ts`](../../../../specs/design-system/ui-kit.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../specs/design-system/fixtures/reference-app.ts) — `uiKitReferenceApp` export
- **Snapshot directory**: `specs/design-system/__snapshots__/ui-kit.spec.ts-snapshots/`
- **Per-family contracts**: [`specs/design-system/component-types/`](../../../../specs/design-system/component-types/)
- **CSS layer**: [`src/infrastructure/css/theme/default-theme-layer.ts`](../../../../src/infrastructure/css/theme/default-theme-layer.ts) — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../decisions.md)

### Cluster → component-types-family mapping

| UI Kit cluster (this story)     | Related per-family contract folder                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ui-kit-buttons                  | (covered in scenes — no dedicated `buttons` family folder)                                                                                                                                       |
| ui-kit-inputs / ui-kit-selects  | [component-types/form-controls/](../../../../specs/design-system/component-types/form-controls/)                                                                                                 |
| ui-kit-toggles / ui-kit-numeric | [component-types/form-controls/](../../../../specs/design-system/component-types/form-controls/)                                                                                                 |
| ui-kit-date                     | [component-types/form-controls/](../../../../specs/design-system/component-types/form-controls/) — `date-picker`                                                                                 |
| ui-kit-overlays                 | [component-types/overlays/](../../../../specs/design-system/component-types/overlays/)                                                                                                           |
| ui-kit-disclosure               | [component-types/navigation/](../../../../specs/design-system/component-types/navigation/) — `tabs` / `accordion`                                                                                |
| ui-kit-feedback                 | [component-types/feedback/](../../../../specs/design-system/component-types/feedback/)                                                                                                           |
| ui-kit-data                     | [component-types/data/](../../../../specs/design-system/component-types/data/)                                                                                                                   |
| ui-kit-layout                   | [component-types/layout/](../../../../specs/design-system/component-types/layout/)                                                                                                               |
| ui-kit-forms                    | (auth-form / crud-form / file-upload are scene-level composites — no dedicated family folder)                                                                                                    |
| ui-kit-navigation               | [component-types/navigation/](../../../../specs/design-system/component-types/navigation/)                                                                                                       |
| ui-kit-typography-in-chrome     | [foundations.md](./foundations.md) (`APP-DESIGN-SYSTEM-FOUNDATIONS-002`) — this cluster is the COMPANION test, exercising typography "as it appears inside an article" rather than in isolation. |

### Why dark mode is exercised via `.dark` class, not `prefers-color-scheme`

Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled at runtime by the command palette — see `command-island.tsx`), NOT on `@media (prefers-color-scheme: dark)`. Playwright's `page.emulateMedia({ colorScheme: 'dark' })` only changes the media-query value and does NOT add the `.dark` class, so the spec helper `setDarkMode(page, enabled)` toggles the class directly.

### Snapshot regeneration

Whenever the kit composition, a v1 token, or the CSS compilation pipeline changes, the baselines are regenerated by a dispatch of `.github/workflows/update-snapshots.yml` on the Linux runner, never on a developer's machine.

### Types with a story of their own

Nine types of the catalogue carry their own behavioural user story beside this
one, under [`component-types/<category>/<type>.md`](./component-types/):

| Type                | Category      | What it publishes                                                       |
| ------------------- | ------------- | ----------------------------------------------------------------------- |
| `avatar`            | display       | A person or a record as a picture, initials, or an overlapping stack    |
| `description-list`  | display       | Term-and-detail pairs as a real `<dl>`                                  |
| `kbd`               | content       | A key or a chord, as `<kbd>` keycaps                                    |
| `input-group`       | form-controls | An input with a leading addon, a trailing addon, or an attached control |
| `date-range-picker` | form-controls | A period, with two months and computed presets                          |
| `rich-text-editor`  | form-controls | The `rich-text` field's editor, reachable from a page                   |
| `code-editor`       | form-controls | The `code` field's editor, reachable from a page                        |
| `filter-bar`        | data          | One filter driving every component bound to its channel                 |
| `preview`           | specialty     | One component type drawn with ONE option set to ONE value (DEC-129)     |
