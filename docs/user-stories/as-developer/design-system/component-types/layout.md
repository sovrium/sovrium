# Design System — Layout component-types

> **Feature Area**: Design System — visual-regression coverage of layout
> primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/`
> **E2E Spec**: `specs/design-system/component-types/layout/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives;
> customization via `app.design.*` only

---

## Overview

The layout category groups five structural primitives in the catalog: `card`,
`container`, `flex`, `grid` and `sidebar`, covered by a single
`_contract.spec.ts`. The chat surface is a display type, `bubble`
([`display.md`](display.md)), and an overlay is a `dialog`
([`overlays-gaps.md`](overlays-gaps.md)): `type: responsive-grid`,
`type: speech-bubble` and `type: modal` are refused at config-decode time with a
message naming the type to write (`retired-types.ts`).

`card` carries two further modes, `specimen` and `scoped`, whose criteria live
with the design-console family in
[`../../pages/design-console/primitives.md`](../../pages/design-console/primitives.md),
because what they assert is behaviour (a stage around the children, a design
boundary) rather than the token styling this file contracts.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT: layout primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `card`, `container`, `flex`, `grid`
and `sidebar` primitives in a
page and have them render with the v1 design system surface tokens,
**so that** my structural compositions look finished with zero theme config,
and any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Renderer-registration note (transparency)

Renderer-registration mix across the five layout primitives:

- `card` — `structural-components.tsx` emits a plain `<div>` carrying
  `elementPropsWithSpacing` + `renderedChildren`.
- `container` — `structural-components.tsx` emits the HTML element named
  by the schema's `element` field (one of `div`, `section`, `main`,
  `aside`, `nav`, `header`, `footer`, `article`; defaults to `<div>`).
- `flex` — `structural-components.tsx` emits a plain `<div>`. The
  renderer does NOT inject `display: flex`; the Tailwind utility classes
  in the author's `props.className` carry the flex behaviour, matching
  how a schema author would compose a flex row in practice.
- `grid` — `structural-components.tsx` emits a plain `<div>`. As with
  `flex`, the renderer does NOT inject `display: grid`; the Tailwind
  utility classes carry the grid behaviour. `grid` additionally resolves
  `props.columns`, `props.responsive.{sm,md,lg}` and `props.gap` into
  `grid grid-cols-N md:grid-cols-N gap-N` via `buildGridClasses`
  (`styling/class-builders.ts`, dispatched from `style-processor.ts`).
- `sidebar` — `structural-components.tsx` line 93 emits a plain `<div>`
  carrying elementProps + content + renderedChildren. The renderer does
  NOT inject sidebar-specific chrome; the Tailwind utility classes in
  the author's `className` carry the visible vertical-nav layout.

For all five primitives the snapshot captures the SSR surface so that
any future v1 token change surfaces as a visible diff.

### Light vs dark mode equivalence

All five primitives re-paint between modes — the wrapping surface tokens
(`bg-background-raised`, `border-border`, `text-foreground`,
`text-foreground-muted`) and the inner-tile tokens
(`bg-background-subtle` for `flex` and `grid` cells, the sidebar nav-item
backgrounds) are mode-sensitive through the
`.dark` cascade. We keep both
light AND dark baselines so the contract stays invariant to any future
markup that adds mode-dependent chrome on top of the current renderers.

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
layout primitive lives at `/component-types/layout/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs.
pages:
  - path: /component-types/layout/card
    components:
      - type: card
        props:
          className: 'flex flex-col gap-2 p-6 bg-card border border-border rounded-md shadow-sm'
        children:
          - { type: text, element: h3, content: 'Card title' }
          - { type: text, element: p, content: 'First line of card body text...' }
          - { type: text, element: p, content: 'Second line shows the card primitive...' }
  - path: /component-types/layout/card-bubble
    components:
      # `card` with `variant: bubble` — the speech bubble.
      # `side` is omitted on purpose: absent still means the
      # tail sits on the sender's side, and a sample that always declared it
      # would leave the default unexercised. The `data-testid` addresses the
      # bubble itself; the bubble branch forwards only `data-testid` and
      # `className`, so it is the one hook available.
      - type: bubble
        content: 'Hi! This is a sample speech bubble — used for chat-style content with v1 info-tinted surface tokens.'
        props:
          className: 'max-w-md'
          data-testid: 'card-bubble'
  - path: /component-types/layout/container
    components:
      - type: container
        props:
          className: 'mx-auto flex max-w-md flex-col gap-3 bg-card border border-border rounded-md p-6'
        children:
          - { type: text, element: h3, content: 'Container heading' }
          - { type: text, element: p, content: 'A container constrains its children...' }
  - path: /component-types/layout/flex
    components:
      - type: flex
        props:
          className: 'flex flex-row gap-3'
        children:
          # Three sample tiles painted with bg-muted.
          - { type: container, children: [...] }
          - { type: container, children: [...] }
          - { type: container, children: [...] }
  - path: /component-types/layout/grid
    components:
      - type: grid
        props:
          className: 'grid grid-cols-3 gap-3'
        children:
          # Six sample cells arranged in a 3x2 grid.
          - { type: container, children: [...] } # cell 1
          - { type: container, children: [...] } # cell 2
          - { type: container, children: [...] } # cell 3
          - { type: container, children: [...] } # cell 4
          - { type: container, children: [...] } # cell 5
          - { type: container, children: [...] } # cell 6
  - path: /component-types/layout/sidebar
    components:
      - type: sidebar
        props:
          className: 'flex flex-col gap-1 w-56 bg-card border border-border rounded-md p-3'
        children:
          - { type: text, element: p, content: 'Workspace' }
          - { type: link, content: 'Dashboard', props: { href: '/dashboard' } }
          - { type: link, content: 'Projects', props: { href: '/projects' } }
          - { type: link, content: 'Settings', props: { href: '/settings' } }
```

### Acceptance Criteria

| Spec ID                                                | Criterion                                                                                                                                                                                   | Status |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-CARD-001                   | `card` renders its catalogue sample, a title and body lines on the card surface, in both the light and the dark scheme                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CARD-006                   | `card` names itself as shadcn/ui does, states its default size and paints the card ground, with its children inside it                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CONTAINER-001              | `container` renders the schema's `element` (default `<div>`) with max-width constraint + heading + paragraph painted with v1 tokens                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FLEX-001                   | `flex` renders a plain `<div>` with three inner tiles arranged in a row via Tailwind `flex flex-row gap-3`, painted with v1 tokens, pinned by the light and dark screenshot baselines       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-GRID-001                   | `grid` renders a plain `<div>` with six inner cells arranged in a 3x2 grid via Tailwind `grid grid-cols-3 gap-3`, painted with v1 tokens, pinned by the light and dark screenshot baselines | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SIDEBAR-001                | `sidebar` renders a plain `<div>` with a branding header + three nav items painted with v1 surface tokens via Tailwind utility classes, pinned by the light and dark screenshot baselines   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LAYOUT-CONTRACT-REGRESSION | Category rollup consolidating all five `@spec` criteria into the canonical `@regression` workflow                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CARD-002                   | `title` and `description` render in the card header, the title above the description and both above the body                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CARD-003                   | `action` renders its component in the header, on the title's row and to its right                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CARD-004                   | `footer` renders its components in the card footer, below the body                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CARD-005                   | `size: sm` names its size and draws its content closer to the card edge than the default size                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CARD-SLOTS-REGRESSION      | A workspace owner reads the current plan from a card with a header action and a footer                                                                                                      | [ ]    |

### The card on the shadcn/ui anatomy

Reference: shadcn/ui Card

`card` is drawn as shadcn/ui's Card at base-nova's values (`-006`). The root is named `card` on `data-slot` and states `data-size="default"`. It is painted on the card ground in the card foreground (`--card`, `--card-foreground`), with rounded-xl corners, and its edge is a faint ring in the foreground colour at a tenth of its strength rather than a border. Its children are spaced 16 pixels apart (`--card-spacing`), and the same 16 pixels pad the card on all four sides.

`variant: specimen` draws a stage around its children, and `variant: scoped` stays bare.

### Card header, action, footer and size

Reference: shadcn/ui Card

shadcn/ui's Card is a header (CardTitle, CardDescription and a CardAction in its corner), a CardContent body and a CardFooter. Sovrium's `card` takes `title`, `description`, `action` (one component), `footer` (a component array) and `size: default | sm`; `children` fill the content.

Slots are read through shadcn's own `data-slot` names (`card-title`, `card-description`, `card-action`, `card-content`, `card-footer`).

A fragment of a page's `components`:

```yaml
- type: card
  title: Team plan
  description: Renews on 1 November 2026
  action: { type: button, variant: outline, size: sm, label: Change plan }
  children:
    - { type: text, element: p, content: 12 of 15 seats in use. }
  footer:
    - { type: button, label: Download last invoice }
```

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/layout/{card,container,flex,grid,sidebar}.ts`
  (the layout category uses flat per-type files, NOT per-component composer
  sub-directories like the data category)
- **Renderers**:
  - `src/presentation/render/registry/structural-components.tsx` (`card`, `container`, `flex`, `grid`, `sidebar` — plain `<div>` or schema-driven HTML element)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
