# react-resizable-panels - Resizable panels

## Overview

**Package**: `react-resizable-panels`
**Version**: 4.27.5
**Purpose**: The `resizable` component type: two panels and a draggable handle, drawn through shadcn/ui's `resizable` anatomy (ADR-045 D3)
**Full Reference**: https://github.com/bvaughn/react-resizable-panels (shadcn's anatomy: https://ui.shadcn.com/docs/components/resizable)
**License**: MIT

The pin is **exact** (`4.27.5`): the payload ceiling below is a measurement of this version.
Version 4 renamed the parts (`Group`, `Panel`, `Separator`; v3 called them `PanelGroup`, `Panel`,
`PanelResizeHandle`). The library replaced the hand-written split pane in the shadcn parity P7
resizable swap; `islands/split-pane-island.tsx` was deleted in the same series.

## Why react-resizable-panels

- **It is what shadcn's resizable is built on.**
- **The handle's keyboard and ARIA are the library's**: the separator role, its value, arrow
  keys and Home/End, and pointer drag with sizing constraints.
- **The cost is size** (v4 ships Group and Grid together), so the library is **lazy-only**.

## Where it is used

| File (under `src/presentation/`)           | Role                                                                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `islands/parts/resizable-primitives.tsx`   | The adapted shadcn `resizable` file: `ResizablePanelGroup`, `ResizablePanel`, `ResizableHandle`. MIT notice; row in `shadcn-provenance` |
| `islands/resizable/resizable-island.tsx`   | The `resizable` island, registered in `islands/island-registry.ts`                                                                      |
| `render/registry/split-pane-component.tsx` | The server-drawn static split (`data-split-pane`, `-first`, `-second`, `-divider`) the island takes over                                |

## How the island takes over the server split

The server draws the two panes as a static split, and whatever they hold, nested islands
included, mounts there first. The island then renders the panel group into the host, **moves**
each pane's nodes into its panel, and hides the static split. Moving rather than copying is what
keeps a nested island alive: its React root stays attached to the same element.

Sizes are the author's: `defaultRatio` is the first panel's share, and `minSize` / `maxSize`
bound the first panel in pixels.

## Adaptations from shadcn

The only departure is the class join: no `cn`, so a `className` adds to the slot's classes.

## Payload

Measured by `Island Payload Budget` (`bun run scripts/drift/check-island-payload-budget.ts --table`),
2026-10-13, Bun 1.4.3:

| Measure                  | Before                                                         | After     | Ceiling   |
| ------------------------ | -------------------------------------------------------------- | --------- | --------- |
| Eager closure (code)     | —                                                              | 260,439 B | 261,000 B |
| `resizable-island` mount | `split-pane-island` 1,227 B (hand-written drag); stub 58,770 B | 60,883 B  | 71,000 B  |

Re-measured 2026-10-31 at 4.15.3, Bun 1.4.4: the `resizable-island` mount is **47,598 B**
(ceiling ratcheted to 56,000 B). 4.15.3 declares `"sideEffects": false`, so the unused `Grid`
is tree-shaken out of the chunk; the eager closure did not move.

Re-measured 2026-11-24 at 4.24.1: the `resizable-island` mount is **50,499 B** (under the
56,000 B ceiling); the eager closure again did not move.

Re-measured 2026-12-20 at 4.27.5, Bun 1.5.0: the `resizable-island` mount is **57,906 B**
(+7,410 B inside `Group`: snap points, `data-resizing` and fractional flex-grow, keyboard and
ARIA fixes after panel swaps, a unitless `defaultSize` sized before mount); the ceiling was
raised to 63,410 B.

`react-resizable-panels` is a row of `LAZY_ONLY_LIBRARIES`
(`scripts/lib/drift/lazy-only-libraries.ts`, markers `data-resize-preview`,
`data-separator-overlay`).

## Common pitfalls

- **v3 names** (`PanelGroup`, `PanelResizeHandle`) do not exist in v4.
- **Copying a pane's nodes** instead of moving them remounts every nested island.
- **4.15 behaviour changes, checked against our usage.** Double-clicking a separator to reset,
  and the imperative `resize()`/`collapse()`/`expand()`, now take space from the nearest panels on
  either side. With the island's two panels and no imperative calls, that is the same panel as
  before. The pointer-release fix (a drag no longer "clicks" the element under the pointer) only
  concerns a boundary without a `Separator`, and the island always renders one.

## References

- react-resizable-panels: https://github.com/bvaughn/react-resizable-panels
- shadcn/ui resizable: https://ui.shadcn.com/docs/components/resizable
- `docs/infrastructure/ui/shadcn.md`
- ADR-045 (`docs/architecture/decisions/045-shadcn-as-the-design-system.md`)
