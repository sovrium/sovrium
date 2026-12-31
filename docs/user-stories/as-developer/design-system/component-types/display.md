# Design System — Display component-types

> **Feature Area**: Design System — visual-regression coverage of display
> primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/display/`
> **E2E Spec**: `specs/design-system/component-types/display/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives;
> customization via `app.design.*` only

---

## Overview

The display category includes `accordion`, `bubble`, `empty`, `item`,
`scroll-area`, `table`, `swatch`, `tabs` and `timeline`. This story covers
`empty`, `item`, `scroll-area`, `table`, `timeline` and `bubble`; `accordion` and
`tabs` are covered by the sibling `display-widgets.spec.ts` (behaviour and ARIA).

`swatch`, the kit type that draws one design token, has its criteria with the
design-console family in
[`../../pages/design-console/primitives.md`](../../pages/design-console/primitives.md):
its claim is about the value it resolves rather than the surface it is painted on.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY: display primitives render v1 styling consistently

**As a** schema author,
**I want to** use any of the five display primitives (`empty`,
`item`, `scroll-area`, `table`, `timeline`) in
a page and have them render
with the v1 design system surface tokens,
**so that** my display surfaces look finished with zero theme config, and
any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Renderer-registration note (transparency)

All five display primitives are registered in `COMPONENT_REGISTRY`
(see `src/presentation/render/registry/component-registry.ts`) —
none of them reaches the `dispatchComponentType` generic-`<div>` fallback.
We keep both light AND dark baselines so any future v1 token change still
surfaces as a visible PNG diff.

The five primitives and their renderers:

- `item` (`structural-components.tsx` → `renderListItem`) emits a real
  `<li>`. The fixture wraps it in a `<main>` container so the markup is
  semantically valid.
- `timeline` draws the rail and one marker per event; their placement is checked
  by the timeline rail story.
- `table` (`special-components.tsx`) builds a real `<table>` with
  `<thead>` / `<tbody>` from `tableHeaders` + `tableRows`.
- `scroll-area` (`island-form-components.tsx`) emits an island SSR
  placeholder with `maxHeight` + `overflow:auto` so the scrollbar chrome
  is exercised before hydration.

### Light vs dark mode equivalence

All five primitives re-paint between modes — the
wrapping surface tokens (`bg-background-raised`, `border-border`,
`bg-background-subtle`) are mode-sensitive through the `.dark` cascade, and
`empty`'s `<icon>` child inherits `currentColor` from the
`text-foreground-muted` token (so the Lucide SVG glyph re-paints too).
`timeline` exercises the role-token marker
dots (`bg-primary` / `bg-success-solid` / `bg-warning-solid`). We keep both
light AND dark baselines so the contract stays invariant to any future
markup that adds mode-dependent chrome on top of the current renderers.

The synthesized global `command-palette` runtime that `render-page` injects
into every page is lazy-built client-side on the first `Cmd+K` and is not
part of the SSR DOM (so it does not pollute the snapshot).

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
display primitive lives at `/component-types/display/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs.
pages:
  - path: /component-types/display/empty
    components:
      - type: empty
        emptyIcon: inbox
        emptyTitle: 'No records yet'
        emptyDescription: 'Create your first record to see it appear here.'
        children:
          - { type: icon, props: { name: inbox, size: 40 } }
          - { type: text, element: h3, content: 'No records yet' }
          - { type: text, element: p, content: 'Create your first record to see it appear here.' }
  - path: /component-types/display/item
    components:
      - type: container
        element: main
        children:
          - { type: item, content: 'List item content' }
  - path: /component-types/display/scroll-area
    components:
      - type: scroll-area
        scrollAreaHeight: '160px'
        scrollOrientation: vertical
        children:
          # 20 placeholder lines that overflow the 160px viewport so the
          # scrollbar chrome is exercised.
          - { type: text, element: p, content: 'Scrollable line 1' }
          # ... (lines 2 through 20)
  - path: /component-types/display/static-table
    components:
      - type: table
        tableHeaders: [Name, Status]
        tableRows:
          - [Alice, Active]
          - [Bob, Pending]
          - [Charlie, Inactive]
  - path: /component-types/display/timeline
    components:
      - type: timeline
        children:
          # Three event rows — marker dot (bg-primary / bg-success-solid /
          # bg-warning-solid) + label + date — composed via container
          # primitives so the vertical timeline shape reads on the snapshot.
          - { type: container, children: [...] }
```

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                                                                                                                                                        | Status |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-001               | `empty` renders the icon + title + description triplet with `text-muted-foreground` SVG inheritance                                                                                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-002               | `empty` renders the `emptyTitle` / `emptyDescription` written TOP-LEVEL, where the schema declares them                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-005               | `type: empty-state` is refused at boot, naming `type: empty` and saying nothing else changes                                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-001                 | `item` renders painted with v1 wrapper tokens                                                                                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-005                 | `type: list-item` is refused at boot, naming `type: item`                                                                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SCROLL-AREA-001               | `scroll-area` renders the island SSR placeholder with `maxHeight:160px` + `overflow:auto`, exercising scrollbar chrome                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-STATIC-TABLE-001              | `table` renders a real `<table>` from `tableHeaders` + `tableRows` with default v1 styling in light + dark                                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TIMELINE-001                  | `timeline` renders the three-event structural timeline sample and stays visible in light and dark mode; the rail and its one marker per event are drawn by the engine, and their placement is checked by the timeline rail story | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-CONTRACT-REGRESSION   | Category rollup consolidating the `@spec` criteria into the canonical `@regression` workflow                                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-001             | The reference `bubble` sample renders the bubble chrome: the tail-side corner squared while the other three stay rounded, over the info-tinted surface                                                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-002             | `type: bubble` with no `align` draws the bubble chrome with its tail on the start side (the bottom start corner square, the other three rounded), in light and dark                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-003             | `type: bubble` with `align: end` moves the tail to the end side: the bottom end corner square, the bottom start corner rounded                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-004             | A `bubble` draws its `children` inside its surface, after its `content`                                                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-005             | `side` on a `bubble` is refused at boot, naming `align: start` and `align: end`                                                                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-006             | `card` with `variant: bubble` is refused at boot, naming `type: bubble` with `align: start` or `align: end`                                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-CONTRACT-REGRESSION-2 | A chat thread declared with `type: bubble` sets each turn to its side, holds its children, and refuses `side`                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-006               | `empty` names its parts as shadcn/ui does: the root stays a status, the title and description sit in a header, and declared content fills a content part that is absent when nothing is declared                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-006                 | An `item` names itself as shadcn/ui does, with its `default` variant and `default` size                                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-007                 | An `item` outside any list is a `<div>`, or a link when it leads somewhere, while an `item` inside a list stays a list item, so the page holds no list item without a list around it                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-STATIC-TABLE-002              | A `table` of written rows is held in a container and names every part as shadcn/ui does, from the table to each header and data cell and the caption, while the author's own attributes stay on the table                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-003               | The children of an `empty` fill its content area, under the title and description                                                                                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-004               | `emptyMedia: icon` (the default) frames the icon in a tile, `emptyMedia: default` draws it unframed, and each names its variant                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-002                 | An `item` draws its `media`, `title`, `description` and `actions` slots in shadcn order: media left, actions right, title above description                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-003                 | An item's `header` and `footer` draw above and below its body                                                                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-004                 | `itemVariant` and `itemSize` are named on the item, and `itemSize: sm` draws a shorter row than the default size                                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-ANATOMY-REGRESSION    | An office manager opens an empty folder, then a folder listing one contract                                                                                                                                                      | [ ]    |

#### `emptyTitle` / `emptyDescription` are read top-level (`-002`)

The two copy fields are declared top-level on the type, beside `emptyIcon`, and
the renderer reads them there. `-002` declares its own component with no children,
so the words can only have come from the fields.

### The shadcn/ui anatomy, before the slots

Reference: shadcn/ui Table

The three types draw shadcn/ui's anatomy and
name it on `data-slot`. An `empty` is `empty`, still a `status`; its title and
description sit in `empty-header`, the title is `empty-title` (text, not a
heading, as shadcn/ui draws it: an empty state must not break the page's
heading order) and the description `empty-description`; declared content fills `empty-content`,
which is not drawn at all when nothing is declared. An `item` is `item`, stating
`data-variant="default"` and `data-size="default"` unless the author's
keys change them. A `table` of written rows sits in a `table-container`, and
the table, its header, body, rows, header cells, data cells and caption are
`table`, `table-header`, `table-body`, `table-row`, `table-head`, `table-cell` and
`table-caption`; the author's attributes, a test id among them, stay on the
`<table>` itself, so the container is the one new element. Every existing
`data-*` name and role stays: the slot names are added beside them.

### Empty content and item slots

Reference: shadcn/ui Empty

Reference: shadcn/ui Item

`empty` and `item` have shadcn/ui's anatomy. `empty` has `emptyMedia: default | icon` (default `icon`, the framed tile) and is a container type, so its `children` fill EmptyContent — the place for the action that ends the emptiness ("Upload a document"). `item` has `itemVariant: default | outline | muted`, `itemSize: default | sm`, and the slots `media`, `title`, `description`, `actions`, `header` and `footer`. shadcn's ItemGroup is a container whose `role` is `list`, and its ItemSeparator is a `separator`; neither is a new type.

`EMPTY-STATE-004` measures both media variants: the framed tile is wider than its glyph, the unframed media is not. Slots are read through shadcn's `data-slot` names.

Declared once as reusable components, then placed on any page by their names:

```yaml
components:
  - name: no-documents
    type: empty
    emptyIcon: folder-open
    emptyTitle: No documents yet
    emptyDescription: Upload a contract or an invoice to share it with your team.
    children:
      - { type: button, label: Upload a document }
  - name: contract-row
    type: item
    itemVariant: outline
    media: { type: icon, props: { name: file-text } }
    title: Maintenance agreement 2026.pdf
    description: Signed by Maison Dufour on 3 March
    actions:
      - { type: button, variant: outline, size: sm, label: Download }
```

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/display/{empty-state,list-item,scroll-area}.ts` + `.../display/timeline/index.ts`; the static-table sample renders the `table` type in its static mode (`src/domain/models/app/pages/components/component-types/data/table/static-rows.ts`)
  (the `timeline` schema lives in a per-component composer sub-directory at
  `display/timeline/index.ts`)
- **Renderers**:
  - `src/presentation/render/registry/display-components.tsx` (`empty` → DEC-026 prestyled dashed module)
  - `src/presentation/render/registry/structural-components.tsx` (`item` → `renderListItem`; `timeline`)
  - `src/presentation/render/registry/special-components.tsx` (`table` → real `<table>`)
  - `src/presentation/render/registry/island-form-components.tsx` (`scroll-area` → island SSR placeholder with `overflow:auto`)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
- **Related**: `specs/design-system/component-types/display/display-widgets.spec.ts` (accordion + tabs)
