# Design System — Data component-types

> **Feature Area**: Design System — visual-regression coverage of the data
> primitives `calendar`, `chart` and `form`
> **Schema**: `src/domain/models/app/pages/components/component-types/data/`
> **E2E Spec**: `specs/design-system/component-types/data/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives;
> customization via `app.design.*` only

---

## Overview

The data category groups ten record-oriented primitives in the catalog:
`calendar`, `chart`, `table`, `timeline`, `form`, `gallery`,
`kanban`, `kpi`, `list`, and `view`. This story covers `calendar`, `chart` and
`form` at their default configuration, with no data. The theming guarantees of
the data islands, read over seeded data, are specified apart:

- `table` → `specs/design-system/component-types/data/data-table.spec.ts`
- `kanban`, `timeline`, `calendar` → `specs/design-system/component-types/data/data-views.spec.ts`

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DATA-GAPS: data gap primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `calendar`, `chart`, and `form` primitives in a
page and have them render with the v1 design system surface tokens,
**so that** my data-oriented surfaces look finished with zero theme config,
and any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Renderer-registration note (transparency)

Renderer-registration mix across the three data gap primitives:

- `calendar` — `island-calendar-component.tsx` line 36 emits a 5x7
  day-grid SSR skeleton (35 placeholder cells) with
  `bg-background-raised` outer container, `border-border` chrome, and
  `bg-background-subtle` skeleton cells. The skeleton is the Suspense
  fallback that the FullCalendar bundle replaces after hydration.
  animate-pulse keyframes are paused by Playwright's `animations:
'disabled'` flag so the rendered chrome is deterministic. No
  `dataSource` is required for the skeleton to paint — the
  `data-views.spec.ts` covers the hydrated calendar with seeded data
  separately.
- `chart` — `island-chart-component.tsx` emits a loading skeleton with
  bar-graph-shaped placeholders on a `bg-background-raised` surface
  with `border-border` chrome. The skeleton is the Suspense fallback
  that the chart bundle replaces after hydration. `chartType: 'bar'`
  keeps the `data-chart-type` attribute deterministic across runs; no
  real `dataSource` or series is required for the skeleton to paint.
- `form` — `interactive-components.ts` line 129 emits a plain `<form>`
  via `renderForm`. Without an `action` prop, the bare `<form>`
  carries `elementProps` + `renderedChildren` only — no CRUD /
  automation / auth variant logic activates. The fixture provides two
  inline `input` children with labels + a default-variant button so
  the snapshot reads as a real form surface painted with v1 tokens.

For all three primitives the snapshot captures the SSR surface so that
any future v1 token change surfaces as a visible PNG diff.

### Light vs dark mode equivalence

All three primitives re-paint between modes — the wrapping surface
tokens (`bg-background-raised`, `border-border`, `text-foreground`) and
the inner-tile / control tokens (the calendar day cells, the chart bar
placeholders, the form input borders + button surface) are
mode-sensitive through the `.dark` cascade. We keep both light AND dark
baselines so the contract stays invariant to any future markup that
adds mode-dependent chrome on top of the current renderers.

### Configuration

The reference app (mounted by the spec) contains no theme override.
Each data gap primitive lives at `/component-types/data/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs.
pages:
  - path: /component-types/data/calendar
    components:
      - type: event-calendar
        defaultView: month
  - path: /component-types/data/chart
    components:
      - type: chart
        chartType: bar
  - path: /component-types/data/form
    components:
      - type: form
        props:
          className: 'flex flex-col gap-3 p-4 bg-card border border-border rounded-md'
        children:
          - type: container
            props: { className: 'flex flex-col gap-1' }
            children:
              - {
                  type: text,
                  element: label,
                  content: 'Email',
                  props: { className: 'text-sm font-medium text-foreground' },
                }
              - type: input
                inputType: email
                props:
                  placeholder: 'you@example.com'
                  className: 'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground'
          - type: container
            props: { className: 'flex flex-col gap-1' }
            children:
              - {
                  type: text,
                  element: label,
                  content: 'Name',
                  props: { className: 'text-sm font-medium text-foreground' },
                }
              - type: input
                inputType: text
                props:
                  placeholder: 'Your full name'
                  className: 'rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground'
          - { type: button, variant: default, label: Submit }
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                                                | Status |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-001             | `calendar` renders a 5x7 day-grid SSR skeleton (35 cells) on `bg-background-raised` with `border-border` chrome and `bg-background-subtle` cell tiles, pinned by the light and dark screenshot baselines | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CHART-001                | `chart` renders a bar-graph SSR skeleton on `bg-background-raised` with `border-border` chrome and a `data-chart-type="bar"` attribute, pinned by the light and dark screenshot baselines                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FORM-001                 | `form` renders a `<form>` carrying two labelled `input` children + a default-variant submit button, painted with v1 surface tokens                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATA-CONTRACT-REGRESSION | Category rollup consolidating all three `@spec` snapshots into the canonical `@regression` baseline                                                                                                      | ✅     |

### Implementation References

- **Schemas**:
  - `src/domain/models/app/pages/components/component-types/data/calendar/{schema,index}.ts`
  - `src/domain/models/app/pages/components/component-types/data/chart/{index,axis,legend,tooltip,aggregate}.ts` + `.../chart/series/series.ts`
  - `src/domain/models/app/pages/components/component-types/data/form/{index,schema,fields}.ts`
    (the data category uses per-component composer sub-directories — each
    `schema.ts` is the directory's entry point that combines sibling files)
- **Renderers**:
  - `src/presentation/render/registry/island-calendar-component.tsx` (`calendar` → 5x7 day-grid SSR skeleton)
  - `src/presentation/render/registry/island-chart-component.tsx` (`chart` → bar-graph SSR skeleton)
  - `src/presentation/render/registry/interactive-components.ts` (`form` → `renderForm` plain `<form>` shape; without an `action` prop the CRUD / automation / auth variants do not activate)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
