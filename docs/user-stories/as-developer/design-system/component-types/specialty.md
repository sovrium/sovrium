# Design System — Specialty component-types

> **Feature Area**: Design System — visual-regression coverage of specialty
> primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/specialty/`
> **E2E Spec**: `specs/design-system/component-types/specialty/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives;
> customization via `app.design.*` only

---

## Overview

The specialty category groups six input-like and high-noise interactive
primitives in the catalog: `comments`, `file-upload`, `language-switcher`,
`number-input`, `reorderable-list`, and `time-picker`, covered by a single
`_contract.spec.ts`.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY: specialty primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `comments`, `file-upload`, `language-switcher`,
`number-input`, `reorderable-list`, and `time-picker` primitives in a page and have them render with the v1 design
system surface tokens,
**so that** my interactive surfaces look finished with zero theme config,
and any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Renderer-registration note (transparency)

Renderer-registration mix across the six specialty primitives:

- `comments` — `social-components.tsx` emits an accessible
  `<section data-component="comments">` keyed by the configured
  `emptyText` copy. The interactive thread (form, list, pagination) is
  layered on top by the comments-API island after hydration. The
  snapshot captures the SSR empty-state surface; any future change to
  the empty-state markup, copy, or v1 surface chrome will diff against
  this baseline.
- `file-upload` — `interactive-components.ts` emits the
  `renderFileUpload` SSR skeleton when `dropZone` is unset (the
  canonical default). The dropzone island marker variant is exercised
  separately by the interactive contract spec where it lands.
- `language-switcher` — `interactive-components.ts` calls
  `renderLanguageSwitcher`, which reads `app.languages` from the schema
  context. The reference app declares a minimal two-language config
  (English default + French) at the top level so the renderer emits the
  real dropdown-variant chrome instead of the "missing app.languages
  configuration" warning placeholder.
- `number-input` — `interactive-components.ts` emits the
  `renderNumberInputIsland` SSR placeholder carrying min / max / step /
  defaultValue / showStepper. The snapshot captures the placeholder +
  stepper chrome; clamp / arrow-key behavior is exercised by the
  hydrated island, not the SSR baseline.
- `reorderable-list` — `reorderable-list-component.tsx` emits a
  `<ul>` of `<li>` rows built directly from the schema's `children`
  array, each carrying a `[data-drag-handle]` span. The inline keyboard
  runtime appended after the `<ul>` is a `<script>` element with no
  visible chrome.
- `time-picker` — `interactive-components.ts` emits the
  `renderTimePicker` skeleton wrapping a native HTML5 `<input
type="time">`. Schema fields (`timeFormat`, `minTime`, `maxTime`,
  `minuteStep`) translate into native input attributes (step in seconds
  = `minuteStep * 60`). The native control IS the final rendered
  chrome — no island hydration is required.
  For all six primitives the snapshot captures the SSR surface so that
  any future v1 token change surfaces as a visible PNG diff.

### Light vs dark mode equivalence

All six primitives re-paint between modes — the wrapping surface tokens
(`bg-background-raised`, `border-border`, `text-foreground`,
`text-foreground-muted`) and the inner-tile / control tokens (the
file-upload skeleton, the language-switcher dropdown chrome, the
number-input stepper buttons, the reorderable-list row backgrounds, and
the native time-picker control) are mode-sensitive through the `.dark`
cascade. The comments empty-state `text-muted-foreground` copy inverts
cleanly across modes. We keep both light AND dark baselines so the
contract stays invariant to any future markup that adds mode-dependent
chrome on top of the current renderers.

### Configuration

The reference app (mounted by the spec) contains no theme override. The
top-level `languages` block (English default + French) is the only
addition required by the `language-switcher` renderer. Each specialty
primitive lives at `/component-types/specialty/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs.
languages:
  default: en
  supported:
    - { code: en, locale: en-US, label: English, direction: ltr }
    - { code: fr, locale: fr-FR, label: Français, direction: ltr }
pages:
  - path: /component-types/specialty/comments
    components:
      - type: comments
        table: posts
        recordId: sample-post-1
        sort: newest
        paginationStyle: loadMore
        limit: 20
        emptyText: 'No comments yet — be the first to share your thoughts.'
  - path: /component-types/specialty/file-upload
    components:
      - type: file-upload
        accept: 'image/*,.pdf'
        maxFileSize: 10485760
        props: { label: 'Upload file' }
  - path: /component-types/specialty/language-switcher
    components:
      # Renderer reads app.languages from the schema context.
      - type: language-switcher
  - path: /component-types/specialty/number-input
    components:
      - type: number-input
        min: 0
        max: 100
        step: 1
        defaultValue: 0
        showStepper: true
        props: { label: 'Quantity' }
  - path: /component-types/specialty/reorderable-list
    components:
      - type: reorderable-list
        props:
          className: 'flex flex-col gap-2 p-3 bg-card border border-border rounded-md list-none'
        reorderable: true
        children:
          - { type: item, content: 'First task — research', props: { id: task-1 } }
          - { type: item, content: 'Second task — draft', props: { id: task-2 } }
          - { type: item, content: 'Third task — review', props: { id: task-3 } }
          - { type: item, content: 'Fourth task — publish', props: { id: task-4 } }
  - path: /component-types/specialty/time-picker
    components:
      - type: time-picker
        timeFormat: 24h
        minTime: '08:00'
        maxTime: '18:00'
        minuteStep: 15
        props: { label: 'Meeting time', className: 'w-full max-w-xs' }
```

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                                                                                                                              | Status |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-COMMENTS-001                  | `comments` renders an accessible `<section data-component="comments">` with the configured `emptyText` copy painted with v1 muted-foreground tokens, pinned by the light and dark screenshot baselines | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILE-UPLOAD-001               | `file-upload` renders the `renderFileUpload` SSR skeleton (no `dropZone`) carrying `accept` + `maxFileSize` hints + the visible label, painted with v1 tokens                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FILE-UPLOAD-002               | Selecting a valid file in the hydrated dropzone `file-upload` renders the picked-file name list (`<ul>`/`<li>`); an oversize file renders the `<p role="alert">` validation error                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-LANGUAGE-SWITCHER-001         | `language-switcher` renders the real dropdown chrome (driven by `app.languages`) painted with v1 surface tokens                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NUMBER-INPUT-001              | `number-input` renders the `renderNumberInputIsland` SSR placeholder with stepper buttons (min 0, max 100, step 1, defaultValue 0) painted with v1 tokens                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-NUMBER-INPUT-002              | Clicking the hydrated `+` stepper raises the `[role="spinbutton"]` value (clamped within min/max) with a styled, non-transparent stepper button                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-REORDERABLE-LIST-001          | `reorderable-list` renders a `<ul>` of four `<li>` rows (each with a `[data-drag-handle]` span) painted with v1 surface tokens                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TIME-PICKER-001               | `time-picker` renders the `renderTimePicker` skeleton wrapping a native `<input type="time">` with `minTime` / `maxTime` / `minuteStep` attributes                                                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPECIALTY-CONTRACT-REGRESSION | Category rollup consolidating all eight `@spec` snapshots into the canonical `@regression` baseline                                                                                                    | ✅     |

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/specialty/{comments,file-upload,language-switcher,number-input,reorderable-list,time-picker}.ts`
- **Renderers**:
  - `src/presentation/render/registry/social-components.tsx` (`comments` → accessible `<section data-component="comments">` with empty-state copy)
  - `src/presentation/render/registry/interactive-components.ts` (`file-upload` → `renderFileUpload` SSR skeleton; `language-switcher` → `renderLanguageSwitcher` reads `app.languages`; `number-input` → `renderNumberInputIsland` SSR placeholder; `time-picker` → `renderTimePicker` native HTML5 `<input type="time">`)
  - `src/presentation/render/registry/reorderable-list-component.tsx` (`reorderable-list` → `<ul>` of `<li>` rows + inline keyboard runtime)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
