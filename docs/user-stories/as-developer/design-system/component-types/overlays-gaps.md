# Design System — Overlays component-types

> **Feature Area**: Design System — visual-regression coverage of overlay
> primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/`
> **E2E Spec**: `specs/design-system/component-types/overlays/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives;
> customization via `app.design.*` only

---

## Overview

The overlays category groups seven primitives: `alert-dialog`, `dialog`,
`drawer`, `hover-card`, `popover`, `toast`, and `tooltip`. This story covers
`dialog`, `hover-card`, `toast` and `tooltip`; the others are covered by the
sibling `overlays.spec.ts`.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-OVERLAYS-GAPS: overlay gap primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `dialog`, `hover-card`, `toast`, and `tooltip`
primitives in a page and have them render fully styled with the v1 design
system,
**so that** my overlay surfaces look finished with zero theme config, and
any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### SSR vs hydrated primitives

Most overlay primitives are hydration-only — their SSR output is a hidden
(`style={{ display: 'none' }}`) placeholder that the island promotes to a
visible portal after mount. The snapshots therefore capture the SSR
placeholder as-is. The wrapper itself paints v1 tokens (`bg-background`,
`text-foreground`, `border-border`), so theming-layer drift on the _surface_
still surfaces as a PNG diff; any future change that adds visible SSR markup
will also diff against the hidden baseline.

Per-primitive SSR shape:

- **`dialog`**: hidden placeholder; the reference-app page pairs it with a
  real "Open Dialog" button so the snapshot reads as the call-to-action
  that surfaces the modal.
- **`hover-card`**: SSR renders the trigger as an `<a class="underline">`
  anchor — visible in the snapshot.
- **`toast`**: SSR renders a real visible `<div>` with the configured
  content and className — the reference-app page styles it as a complete
  info notification, so the snapshot is fully painted chrome.
- **`tooltip`**: SSR is an empty `<span>` placeholder; the reference-app
  page pairs it with a question-mark badge that represents how a tooltip
  host typically presents in documentation.

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
overlay-gap primitive lives at `/component-types/overlays/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs
pages:
  - path: /component-types/overlays/dialog
    components:
      - type: container
        children:
          - { type: button, variant: default, label: 'Open Dialog' }
          - {
              type: dialog,
              title: 'Confirm action',
              description: 'Review the details below before continuing.',
            }
  - path: /component-types/overlays/hover-card
    components:
      - type: container
        children:
          - { type: text, element: p, content: 'Hover over the name to reveal more details:' }
          - { type: hover-card, props: { triggerLabel: '@sovrium-team' } }
  - path: /component-types/overlays/toast
    components:
      - type: toast
        props: { className: 'flex items-start gap-3 rounded-md border …', role: status }
        children:
          - {
              type: container,
              props: { className: 'h-8 w-8 bg-success-bg …' },
              children: [{ type: text, content: '✓' }],
            }
          - type: container
            children:
              - { type: text, element: p, content: 'Changes saved' }
              - { type: text, element: p, content: 'Your edits have been published successfully.' }
  - path: /component-types/overlays/tooltip
    components:
      - type: container
        children:
          - { type: text, element: span, content: 'API rate limit' }
          - {
              type: container,
              props: { className: '… rounded-full border-border' },
              children: [{ type: text, content: '?' }],
            }
          - { type: tooltip, tooltipContent: 'Rate limit applies per API key, not per user.' }
```

### Acceptance Criteria

| Spec ID                                                  | Criterion                                                                                                                                              | Status |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DIALOG-001                   | `dialog` wrapper paints v1 surface tokens + the paired trigger button renders v1 `.btn` styling                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-HOVER-CARD-001               | `hover-card` SSR trigger anchor paints v1 `text-primary` + `underline` tokens, pinned by the light and dark screenshot baselines                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TOAST-001                    | `toast` renders a complete info notification with v1 surface + role-tinted icon area, pinned by the light and dark screenshot baselines                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TOOLTIP-001                  | `tooltip` wrapper paints v1 surface tokens + the paired question-mark host renders v1 border tokens, pinned by the light and dark screenshot baselines | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-CONTRACT-REGRESSION | Category rollup consolidating the four `@spec` snapshots into the canonical `@regression` baseline                                                     | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Dialog, Hover Card, Tooltip

The hydrated popups are drawn with shadcn/ui's anatomy and carry its `data-slot` names beside their `data-*` names: `dialog-content` and its parts for `dialog`, `hover-card-trigger` and `hover-card-content` for `hover-card`, `tooltip-trigger` and `tooltip-content` for `tooltip`. The dialog and the hover card draw a faint ring instead of a border, and the hover card draws no arrow.

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/overlays/{dialog,hover-card,toast,tooltip}.ts`
- **Renderers**:
  - `src/presentation/render/registry/island-overlay-components.tsx` (dialog, hover-card, tooltip — hydration-only placeholders)
  - `src/presentation/render/registry/structural-components.tsx` (toast — visible SSR)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
