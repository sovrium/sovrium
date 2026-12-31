# Island Theming — Display Widgets (KPI & Gallery)

> **Feature Area**: Theming - Prebuilt Island Token Consumption
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
> **E2E Specs**: `specs/design-system/component-types/display/display-widgets.spec.ts`

---

## Overview

The prebuilt display-widget islands (`kpi`, `gallery`, `chart`) consume the design-system v1 default token layer so their surfaces render fully styled with **zero theme configuration**. A partial (single-token) theme never unstyles a card, `baseline: 'replace'` still keeps a non-transparent neutral floor, and explicit author surface tokens (`border`) win on the migrated chrome (`bg-background-raised`, `border-border`). The `chart` island draws its axis lines (recharts, inside shadcn's chart container) with `stroke="var(--color-border)"`, so an author `border` token recolors the axis chrome.

---

## US-THEMING-ISLANDS-DISPLAY-WIDGETS: Display Widgets Theming Guarantees

**As a** developer,
**I want to** drop `kpi` and `gallery` widgets onto a page and have their card surfaces render fully styled and themeable,
**so that** the widgets look finished with zero theme config, a one-token theme never unstyles them, `baseline: 'replace'` keeps a neutral floor, and my author `border` token recolors the card chrome.

### Configuration

```yaml
design:
  baseline: replace
  colors:
    background: '#ffffff'
    foreground: '#111111'
    primary: '#7c3aed'
    border: '#cccccc'
pages:
  - name: dashboard
    path: /
    components:
      - type: kpi
        label: Monthly Revenue
        dataSource:
          table: orders
      - type: gallery
        dataSource:
          table: products
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                 | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-003 | Zero-config KPI renders a non-transparent, styled card surface with a visible border      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-006 | A single-token (primary-only) theme keeps the KPI fully styled and legible                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-001 | `baseline: 'replace'` with primary-only keeps a non-transparent neutral floor             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-002 | `baseline: 'replace'` with explicit author surface tokens: the author `border` value wins | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-004 | Zero-config gallery renders a non-transparent, styled card surface with a visible border  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-007 | An author `border` token recolors the gallery card border while the surface stays painted | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-005 | Zero-config chart draws no axis baseline and inks its grid rules in the border role       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-008 | An author `border` token recolors the chart grid rules (`var(--color-border)`)            | ✅     |

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/display/display-widgets.spec.ts`
