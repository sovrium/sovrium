# Design System — Content component-types

> **Feature Area**: Design System — visual-regression coverage of content
> primitives (full category)
> **Schema**: `src/domain/models/app/pages/components/component-types/content/`
> **E2E Spec**: `specs/design-system/component-types/content/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives;
> customization via `app.design.*` only

---

## Overview

The content category groups nine primitives in the catalog: `audio`,
`code` (shadcn/ui's Code Block; its reference-app page keeps the older
`code-element` path), `icon`, `iframe`, `image`, `search-input`, `text`, `toc`,
and `video`. All nine are covered by a single `_contract.spec.ts`.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT: content primitives render v1 styling consistently

**As a** schema author,
**I want to** use any of the nine content primitives (`audio`, `code`,
`icon`, `iframe`, `image`, `search-input`, `text`, `toc`, `video`) in a page
and have them render fully styled with the v1 design system,
**so that** my content surfaces look finished with zero theme config, and
any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Inline media payloads (no external URLs)

The reference fixtures use stable inline payloads — never external URLs —
because CI fetches against third-party hosts are flaky and rotate the
rendered pixels, which would invalidate the PNG baselines on every run:

| Type           | Payload                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| `image`        | A 1x1 transparent PNG inlined as `data:image/png;base64,…`                    |
| `audio`        | A 44-byte silent RIFF/WAVE header inlined as `data:audio/wav;base64,…`        |
| `video`        | The smallest valid MP4 sentinel inlined as `data:video/mp4;base64,…`          |
| `iframe`       | `about:blank` — the built-in empty-document sentinel                          |
| `icon`         | Lucide SVG resolved by kebab-case `name` (no external fetch)                  |
| `code`         | Inline source text rendered on the Code Block anatomy (see below)             |
| `search-input` | SSR `<div>` wrapping a native `<input type="search">` (no external chrome)    |
| `text`         | Inline string content dispatched per `element` (h1..h6, p, span, label, etc.) |
| `toc`          | Auto-generated `<nav>` from sibling heading components on the same page       |

### Light vs dark mode equivalence

Some content primitives render the same pixels in both modes:

- `audio` and `video` — the native `<audio controls>` / `<video controls>`
  chrome is UA-painted, not driven by theme tokens; the wrapping
  `bg-background` / `text-foreground` surface still re-paints between
  modes (so any future regression on those wrapper tokens surfaces as a
  diff), but the player UI itself stays constant.
- `image` — the 1x1 transparent PNG has no pixels to re-paint; the wrapper
  border + background tokens still pick up the `.dark` cascade.
- `search-input` — the inner `<input type="search">` is UA-painted; the SSR
  wrapper paints v1 surface tokens, so diffs surface through the wrapper.

This is intentional: we keep both light AND dark baselines so the contract
stays invariant to any future markup that _does_ re-paint per mode (e.g.
a hypothetical `audio` waveform overlay, or `image` chrome that adds a
mode-tinted overlay). When a future change adds visible mode-dependent
markup, the existing dark baselines will surface the diff against the
"identical-pixel" baselines.

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
content primitive lives at `/component-types/content/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs.
# Inline base64 payloads have been replaced with `…` for readability.
pages:
  - path: /component-types/content/audio
    components:
      - type: audio
        props:
          src: 'data:audio/wav;base64,…'
          controls: true
          preload: metadata
          aria-label: Sample audio
  - path: /component-types/content/code-element
    components:
      - type: code # the page path keeps the older `code-element` name
        content: 'const greet = (name: string): string => { ... }'
        props:
          language: typescript
  - path: /component-types/content/icon
    components:
      - type: container
        children:
          - { type: icon, props: { name: check-circle, aria-label: Success } }
          - { type: icon, props: { name: alert-triangle, aria-label: Warning } }
          - { type: icon, props: { name: info, aria-label: Information } }
          - { type: icon, props: { name: star, size: 32, color: 'oklch(75% 0.18 70)' } }
          - { type: icon, props: { name: arrow-right, size: 20, aria-label: Next } }
  - path: /component-types/content/iframe
    components:
      - type: iframe
        props: { src: about:blank, width: 320, height: 180, title: Sample embed }
  - path: /component-types/content/image
    components:
      - type: container
        children:
          - {
              type: image,
              props: { src: 'data:image/png;base64,…', alt: Default, width: 96, height: 64 },
            }
          - { type: image, variant: avatar, props: { src: 'data:image/png;base64,…', alt: Avatar } }
          - {
              type: image,
              variant: thumbnail,
              props: { src: 'data:image/png;base64,…', alt: Thumbnail, width: 80, height: 80 },
            }
          - {
              type: image,
              variant: hero,
              props: { src: 'data:image/png;base64,…', alt: Hero, width: 160, height: 60 },
            }
  - path: /component-types/content/search-input
    components:
      - type: search-input
        publishes: { bindTo: docs-search, param: q }
        props:
          id: docs-search
          placeholder: Search...
  - path: /component-types/content/text
    components:
      - type: container
        children:
          - { type: text, element: h2, content: The quick brown fox jumps over the lazy dog }
          - {
              type: text,
              element: p,
              content: 'Paragraph text rendered through the v1 typography scale...',
            }
          - { type: text, element: span, content: inline span }
          - { type: text, element: label, content: Email, required: true }
  - path: /component-types/content/toc
    components:
      - type: container
        children:
          - { type: text, element: h2, content: Introduction }
          - { type: text, element: h3, content: Background }
          - { type: text, element: h2, content: Implementation }
          - { type: toc }
  - path: /component-types/content/video
    components:
      - type: video
        props:
          src: 'data:video/mp4;base64,…'
          controls: true
          preload: metadata
          width: 320
          height: 180
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                | Status |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-AUDIO-001          | `audio` renders the native `<audio controls>` chrome inside the v1 wrapper (`bg-background`, `border-border`), pinned by the light and dark screenshot baselines         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CODE-ELEMENT-001   | `code` renders default v1 styling in light and dark: its framed `<pre><code>` with the copy button                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ICON-001           | `icon` resolves Lucide kebab-case names to SVG glyphs that inherit `currentColor` from the v1 foreground token, pinned by the light and dark screenshot baselines        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-IFRAME-001         | `iframe` renders the embed with v1 surface chrome on the wrapper element, pinned by the light and dark screenshot baselines                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-IMAGE-001          | `image` renders every `ImageVariantSchema` literal (default/avatar/thumbnail/hero) with variant-specific border-radius transforms                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SEARCH-INPUT-001   | `search-input` renders the SSR `<div>` wrapper with v1 surface tokens around a native `<input type="search">`                                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TEXT-001           | `text` element-dispatches across the heading, paragraph, inline-span and required-`label` branches in a single sample, pinned by the light and dark screenshot baselines | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TOC-001            | `toc` auto-resolves anchors from sibling heading components and emits `<nav aria-label="Table of contents">`, pinned by the light and dark screenshot baselines          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-VIDEO-001          | `video` renders the native `<video controls>` chrome with v1 wrapper tokens (`bg-background-raised`, `border-border`), pinned by the light and dark screenshot baselines | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CONTENT-REGRESSION | Category rollup consolidating the nine `@spec` snapshots into the canonical `@regression` baseline                                                                       | ✅     |

### The `code` type is shadcn/ui's Code Block

The `code` type answers to shadcn/ui's Code Block under its existing literal, so
no config changes. Its anatomy is the one shadcn/ui documents, named by
`data-slot`: `code-block` (carrying `data-size` and `data-variant`),
`code-block-header`, `code-block-title`, `code-block-actions`,
`code-block-copy-button` (carrying `data-copied` while it confirms a copy),
`code-block-content`, `code-block-code`, one `code-block-line` per source line
(carrying `data-variant`: default, added, removed or highlighted) holding its
`code-block-line-content`, and `code-block-footer` for a command's output.
Markdown fences are drawn with the same anatomy.

The behaviour of each part, and of the `wrap`, `startLine`, `highlightLines`,
`size` and `variant` options, is specified where the block's behaviour lives:
[US-PAGES-LAYOUT-CONTENT-BLOCKS-002](../../pages/layout/content-blocks.md)
(`APP-PAGES-CONTENT-060` … `-067`) for the component, and
[US-PAGES-LAYOUT-MARKDOWN-PAGES-004 and -011](../../pages/layout/markdown-pages.md)
(`APP-PAGES-MARKDOWN-056` … `-058`) for fences. This story keeps the visual
contract; the baselines are minted by
the snapshot workflow only.

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/content/{audio,code-element,icon,iframe,image,search-input,text,toc,video}.ts` (`code-element.ts` declares the `code` type)
- **Renderers**:
  - `src/presentation/render/elements/media-renderers.tsx` (audio, image variants, iframe, video)
  - `src/presentation/render/elements/icon-renderer.tsx` (icon — Lucide SVG resolver)
  - `src/presentation/render/elements/interactive-renderers.tsx` (search-input — SSR wrapper)
  - `src/presentation/render/registry/code-block-component.tsx` + `code-block-frame.tsx` (code — the Code Block anatomy)
  - `src/presentation/render/registry/text-components.tsx` (text → element dispatch)
  - `src/presentation/render/registry/toc-component.tsx` (toc — auto-resolved `<nav>`)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
