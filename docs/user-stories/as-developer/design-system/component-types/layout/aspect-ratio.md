# Design System — `aspect-ratio`

> **Feature Area**: Design System — the layout primitive that holds one child at a fixed width-to-height ratio
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/aspect-ratio.ts`
> **E2E Spec**: `specs/design-system/component-types/layout/aspect-ratio.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Aspect Ratio

---

## Overview

A video, a map or a cover image has a shape before it has a size. `aspect-ratio` is the frame that keeps the shape: one child, a declared ratio, and a height that follows the width at every screen size.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-LAYOUT-ASPECT-RATIO: one child, held at a fixed ratio

**As a** schema author,
**I want to** wrap an image, a video, an embedded frame, a map or a QR code in a box that keeps a declared width-to-height ratio,
**so that** the media keeps its shape at every screen width without a fixed height or a styling trick.

### The ratio is required, and written the way a reader says it

`ratio` takes `"16/9"` or a positive number (`1` for a square, `0.75` for a portrait card). It has no default: shadcn/ui's Aspect Ratio has none either, and a frame whose shape was guessed is a frame the author did not choose. `-001` and `-002` assert the two spellings by measuring the rendered box at two widths, because a frame that holds its ratio at one width only is a fixed height that happened to match.

### Exactly one child, and only a medium

The frame holds one component: `image`, `video`, `iframe`, `map` or `qr-code`. A second child has nowhere to go — the frame is sized by its ratio, not by its content — so two children are refused at validation rather than stacked out of the box. A child of another type (a `text`, a `table`) is refused the same way: text reflows and a table grows, so neither has a shape a ratio can keep. `-004` and `-005` pin both refusals; `-003` pins that the one accepted child fills the frame edge to edge.

### Configuration

The fence is a fragment of a page's `components`:

```yaml
- type: aspect-ratio
  ratio: 16/9
  children:
    - type: video
      props:
        src: /media/onboarding-tour.mp4
- type: aspect-ratio
  ratio: 1
  children:
    - type: image
      props:
        src: /media/team/ada-lovelace.avif
        alt: Ada Lovelace, head of research
```

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                        | Status |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-001        | A `ratio` written as `"16/9"` draws a box whose width is 16/9 of its height, at a desktop and at a phone width   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-002        | A numeric `ratio` of `1` draws a square box                                                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-003        | The one child fills the frame edge to edge                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-004        | A frame holding two children is refused at validation, and the message names `aspect-ratio` and its single child | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-005        | A frame holding a child that is not a medium (`text`) is refused at validation, and the message names the type   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-006        | A frame declaring no `ratio` is refused at validation, and the message names `ratio`                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ASPECT-RATIO-REGRESSION | An author frames a video and a portrait in fixed shapes, and the shapes hold at two widths                       | ✅     |

### Implementation Notes

- **Measured, not styled.** `-001` reads the rendered box with `getBoundingClientRect` at 1280 and at 390 pixels; no criterion reads a class name, so the CSS `aspect-ratio` property and any other mechanism satisfy it alike.
- **Joins `CONTAINER_TYPES`** with a refinement capping `children` at one; the refusal sentence names the frame and its one child rather than the generic container message.

### Implementation References

- **Related**: [`image`](../content.md) and the media types it frames
