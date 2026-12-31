# Design System — Interactive component-types

> **Feature Area**: Design System — visual-regression coverage of interactive primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/interactive/`
> **E2E Spec**: `specs/design-system/component-types/interactive/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The interactive category groups the five action-affording primitives —
`button`, `badge`, `alert`, `link`, and `button-group`. Each must render its
canonical default config against the v1 OKLCH token layer with **zero
`app.design` override** and produce stable PNG snapshots in both light and
dark modes. These primitives carry the heaviest theming surface in the
catalog: the `.btn`, `.btn-*`, `.badge-*`, and `.alert-*` component-class
layers all resolve through `ROLE_TOKEN_BRIDGE`, so any theming-layer drift
ripples through every page that uses them.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-INTERACTIVE: interactive primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `button`, `badge`, `alert`, `link`, and `button-group`
primitives in a page and have them render fully styled with the v1 design
system,
**so that** my action surfaces look finished with zero theme config, and any
future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
interactive primitive lives at `/component-types/interactive/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs
pages:
  - path: /component-types/interactive/button
    components:
      - type: container
        children:
          - { type: button, variant: default, label: 'Default' }
          - { type: button, variant: secondary, label: 'Secondary' }
          - { type: button, variant: destructive, label: 'Destructive' }
          - { type: button, variant: outline, label: 'Outline' }
          - { type: button, variant: ghost, label: 'Ghost' }
          - { type: button, variant: link, label: 'Link' }
  - path: /component-types/interactive/badge
    components:
      - type: container
        children:
          - { type: badge, badgeVariant: default, content: 'Default' }
          - { type: badge, badgeVariant: secondary, content: 'Secondary' }
          - { type: badge, badgeVariant: destructive, content: 'Destructive' }
          - { type: badge, badgeVariant: outline, content: 'Outline' }
          - { type: badge, variant: status, statusColor: green, status: 'Online' }
  - path: /component-types/interactive/alert
    components:
      - type: container
        children:
          - { type: alert, alertVariant: default, content: 'Default alert.' }
          - { type: alert, alertVariant: info, content: 'Info alert ...' }
          - { type: alert, alertVariant: success, content: 'Success alert ...' }
          - { type: alert, alertVariant: warning, content: 'Warning alert ...' }
          - { type: alert, alertVariant: destructive, content: 'Destructive alert ...' }
  - path: /component-types/interactive/link
    components:
      - type: container
        children:
          - { type: link, content: 'Visit Sovrium documentation', props: { href: '/docs' } }
          - { type: text, element: p, content: 'Inline links flow within text.' }
  - path: /component-types/interactive/button-group
    components:
      - type: button-group
        props: { label: 'Edit actions' }
        children:
          - { type: button, variant: default, label: 'Save' }
          - { type: button, variant: default, label: 'Cancel' }
          - { type: button, variant: destructive, label: 'Delete' }
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                                  | Status |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-001               | `button` renders every `ButtonVariantSchema` literal with v1 `.btn`/`.btn-*` styling                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BADGE-001                | `badge` renders every `BadgeVariantSchema` literal plus the status-indicator mode, pinned by the light and dark screenshot baselines                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ALERT-001                | `alert` renders every `AlertVariantSchema` literal with v1 role-tinted backgrounds, pinned by the light and dark screenshot baselines                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LINK-001                 | `link` renders standalone and inline links with v1 underline + primary-color tokens, pinned by the light and dark screenshot baselines                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-GROUP-001         | `button-group` wraps default + destructive child buttons with a single visually-merged bar                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-002               | `size` takes shadcn's four text sizes `xs`, `sm`, `default` and `lg`; each button names its size and is taller than the one before it                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-003               | An icon size (`icon-xs`, `icon-sm`, `icon`, `icon-lg`) renders a square, icon-only button whose accessible name is its `label`                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-004               | An icon size without an `icon`, or without a `label`, is refused at validation, naming the missing key                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-005               | A `button` names its part as shadcn/ui's Button does: `data-slot="button"`, `data-variant` and `data-size`, each `default` when left out, and still takes the author's props               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-006               | Every `button` variant and size carries base-nova's `buttonVariants` recipe and no class the registry does not write: one focus ring, no ring offset                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-007               | A destructive `button` is tinted by default (the destructive colour as its ink, a faint destructive ground) and solid red only where the app opts in through `design.components.button`    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-008               | In an app that declares only its `primary`, a primary `button`'s hover and pressed fills are that primary, never a near-black                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-009               | A `button` with `props.href` is a link drawn as a button: an anchor carrying the address, `target` and `rel`, and the button's part attributes; a script address draws no address          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BUTTON-010               | An icon-only `button` (an `icon`, no text) nested inside a layout is an inline flex box whose icon sits at its centre, within a pixel on each axis                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BADGE-002                | `badgeVariant: ghost` renders a badge that names its variant, beside the four existing variants                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BADGE-003                | `badgeVariant: link` with `href` renders the badge as a link that navigates to `href`                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BADGE-004                | A navigation item badge accepts the `ghost` and `link` variants                                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-BADGE-005                | `badgeVariant: success`, `warning` and `info` validate and render a status badge per tone, each naming its variant in `data-variant` and drawn in a colour of its own                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-INTERACTIVE-REGRESSION-2 | A bookkeeper builds an invoice toolbar from sized buttons and the new badge variants                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ALERT-002                | An `alert` with a `title` draws shadcn's alert: a `role="alert"` root naming its tone in `data-variant`, a leading icon, the title in `alert-title` and the message in `alert-description` | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ALERT-003                | An `alert` without a `title` draws no title row, and an alert written with `props.variant` and child components keeps its tone and puts the children in the description                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ALERT-004                | Every alert tone is painted by base-nova's alert recipe (a full-width grid with a large radius, a border and compact padding) on the card surface                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ALERT-005                | A `destructive` alert sets its message in the destructive ink, which differs from the default alert's                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ALERT-006                | The `info`, `success`, `warning` and `destructive` alerts each lead with an icon of their own                                                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ALERT-007                | A dismissible alert holds its close button in the `alert-action` slot, and closing it hides that alert only                                                                                | ✅     |

### Status tones on a badge (DEC-784)

`alert` and `badge` carry `info`, `success` and `warning` as Sovrium extensions of
shadcn's variants (ADR-045 D5). On a badge the three are painted from the theme's
status roles the way the alert's icons are (`success-solid`, `warning-solid`,
`info-solid`), tinted like base-nova's `destructive` badge rather than solid. A
running state reads `info`; there is no `running` literal: a state is a value of
the data, the tone is how it reads.

### Button sizes and badge variants

Reference: shadcn/ui Button

Reference: shadcn/ui Badge

shadcn/ui's button has a size scale of its own: four text sizes, `xs`, `sm`, `default` and `lg`, and four icon-only sizes, `icon-xs`, `icon-sm`, `icon` and `icon-lg`. `button.size` takes that scale (`ButtonSizeSchema`), and `default` is its default. An icon-only button has no visible text, so it is accessible only through its `label`: an icon size without an `icon`, or without a `label`, is refused at validation rather than rendered as a button no screen reader can name (`-004`).

`BadgeVariantSchema` has shadcn's `ghost` and `link`. A `link` badge with an `href` is a link to it, which is how a count such as "3 unpaid" becomes the way to the unpaid invoices. The same enum is read by a navigation item's badge, so both variants reach it too (`BADGE-004`).

The no-icon refusal must not blame the `label` the config carries, since a message that only echoes the size `icon` would otherwise pass. The criteria read roles, accessible names, `data-size`, `data-variant` and measured boxes, never a class.

A fragment of a page's `components`:

```yaml
- type: button
  label: Send invoice
  size: lg
- type: button
  size: icon-sm
  icon: printer
  label: Print invoice
- type: badge
  badgeVariant: link
  content: 3 unpaid
  href: /invoices/unpaid
```

### The button is base-nova's (`BUTTON-006` … `-008`)

Reference: shadcn/ui Button, base-nova style

The `button` component type follows base-nova's Button: a tint for `destructive` (`bg-destructive/10 text-destructive`), one focus ring (`focus-visible:ring-3 ring-ring/50` with `border-ring`) and its primary at 80 % on hover.

- `-006` compares the class list of a button per variant and per size with base-nova's own `buttonVariants` strings: every token of the variant and of the size, the base's state tokens, and nothing the registry does not write (the legacy `btn` / `btn-*` hooks aside). It is a class-string read because the criterion is the registry's recipe.
- `-007` reads the destructive button's paint: its label in the destructive colour on a ground that is not solid. A solid red stays available to an app that wants it, through the per-type styling key that already exists — `design.components.button.variants.destructive.root` — and the criterion holds that opt-in too.
- `-008` reads a primary button's fill at rest, under the pointer and pressed, in an app that declares a blue `primary` and nothing else: all three are that blue, never a near-black.

### A button that names an address is a link

A `button` with `props: { href, target, rel }` is drawn as shadcn/ui draws its Button as a link: an `<a>` carrying the address, its `target` and `rel`, the button's `data-slot`, `data-variant` and `data-size`, and its recipe. The address, filled from the record like any prop, is held to the rule a link's address follows — a path on this site or a web address; a script address is drawn without one. Validation does not refuse `href` on a button: the anchor is the useful reading of what the author wrote. The `button` renderer in `src/presentation/render/registry/interactive-components.ts` hands every button to `renderButton` (`src/presentation/render/elements/button-renderer.tsx`); the part attributes come from `withSizeAndIcon` (`button-icon-parts.tsx`).

### Alert on shadcn/ui's anatomy

Reference: shadcn/ui Alert

shadcn/ui's alert is a card-surfaced block of four parts: a leading icon, a title, a description, and an action slot. `alert` follows base-nova's recipe. The root is `data-slot="alert"` with `role="alert"` and the tone in `data-variant`; `alertVariant`, the older top-level `variant` and `props.variant` all name the tone, and `props.dismissible` draws a close button inside `alert-action`. The message is `content`, or the alert's child components when it has no `content`.

`title` is the bold heading shadcn draws above the description. An alert with no `title` draws no title row.

`default` and `destructive` are shadcn's tones. `info`, `success` and `warning` stay as Sovrium's extensions on the same card surface: the message keeps the card's ink and the icon carries the tone, so each status tone leads with an icon of its own (info, a circled check, a triangle, a circled exclamation mark for destructive). Only `destructive` recolours the message.

A fragment of a page's `components`:

```yaml
- type: alert
  alertVariant: destructive
  title: Payment failed
  content: The card ending 4242 was declined. Try another card.
- type: alert
  alertVariant: success
  content: Version 2.4 is live in production.
  props:
    dismissible: true
```

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/interactive/{button,badge,alert,link,button-group}.ts`
- **Renderers**:
  - `src/presentation/render/registry/interactive-components.ts` (button, badge, alert, link)
  - `src/presentation/render/registry/navigation-components.tsx` (button-group)
- **Component classes**: `.btn`, `.btn-*`, `.badge-*`, `.alert-*` minted by the v1 component-class layer
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
