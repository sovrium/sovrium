# Embla Carousel - Carousel track

## Overview

**Package**: `embla-carousel-react`
**Version**: 8.6.0
**Purpose**: The track of a `carousel` (a gallery's cards, one slide each), drawn through shadcn/ui's `carousel` anatomy (ADR-045 D3)
**Full Reference**: https://www.embla-carousel.com (shadcn's anatomy: https://ui.shadcn.com/docs/components/carousel)
**License**: MIT

The pin is **exact** (`8.6.0`); it brings `embla-carousel` and `embla-carousel-reactive-utils`
at the same version. Embla replaced the hand-written slide track in the shadcn parity P7
carousel swap; `islands/gallery/gallery-carousel.tsx` was deleted in the same series.

## Why Embla

- **It is what shadcn's carousel is built on.**
- **Scrolling, snapping, drag and momentum are the library's**, in a small dependency-free core.
- A grid gallery never needs it, so it is **lazy-only** and loaded only by a `carousel`.

## Where it is used

| File (under `src/presentation/islands/`) | Role                                                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `parts/carousel-primitives.tsx`          | The adapted shadcn `carousel` file: the track, its previous/next controls and the arrow keys. MIT notice; row in `shadcn-provenance` |
| `gallery/gallery-island.tsx`             | `import()`s the parts for a `carousel` only (`React.lazy`); until they load, the cards are drawn as the same list without the track  |

## Adaptations from shadcn

Each is a rule the hand-written track already kept:

- **The track is a list** (`ul` / `li`), not a run of `group`s: the cards are a collection, and a
  list tells a screen reader how many there are and where in them the reader is.
- **The controls sit in a strip of their own under the track**, not over its first and last
  slide, so they never cover the content they page.
- **No `Button`, no `cn`.** The controls carry base-nova's outline icon-button classes directly,
  and class lists are joined.
- **Every slide is rendered**, whatever is in view: a track that drew only the visible slide
  would cut a bound list without telling the reader.

## Payload

Measured by `Island Payload Budget` (`bun run scripts/drift/check-island-payload-budget.ts --table`),
2026-10-13, Bun 1.4.3:

| Measure                     | Before (re-export stub) | After     | Ceiling   |
| --------------------------- | ----------------------- | --------- | --------- |
| Eager closure (code)        | —                       | 260,439 B | 261,000 B |
| `carousel-primitives` mount | 20,124 B                | 23,010 B  | 32,000 B  |

`carousel-primitives` is its own `import()` root, so the gallery island's mount does not carry
it. `Embla` is a row of `LAZY_ONLY_LIBRARIES` (`scripts/lib/drift/lazy-only-libraries.ts`,
markers `slidesInView`, `slideFocusStart`).

## Common pitfalls

- **Importing the parts statically from the gallery island** puts Embla in every grid gallery's
  mount.
- **Rendering only the slides in view** hides the rest of a bound list from a screen reader.

## References

- Embla Carousel: https://www.embla-carousel.com
- shadcn/ui carousel: https://ui.shadcn.com/docs/components/carousel
- `docs/infrastructure/ui/shadcn.md`
- ADR-045 (`docs/architecture/decisions/045-shadcn-as-the-design-system.md`)
