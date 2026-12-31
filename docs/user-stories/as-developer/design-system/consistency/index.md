# Design System — Cross-component consistency invariants

> **Feature Area**: Design System — invariants spanning multiple components
> **Status**: no invariant has a story of its own; the bucket is reserved
> **Decision**: [DEC-025](../../../decisions.md)

---

## Overview

Cross-component invariants are properties of the design system that span more than one component and that a per-component snapshot tier cannot easily prove. Examples (not exhaustive):

- **Token cascade invariant**: changing `app.design.colors.primary` flips the color of every component that consumes `--color-primary` on the next request — no per-component opt-in.
- **Mode-invariance invariant**: the `--sv-scrim` token (modal backdrop) stays dark in both light and dark modes — confirmed by the scene snapshots that include a modal.
- **Type-pairing invariant**: the `font-display` token cascades from `font-sans` by default so display headings stay in the same family as body text — surfaceable when a future v1 step differentiates them.

No invariant has a story of its own yet. The first one that needs locking adds its `APP-DESIGN-SYSTEM-CONSISTENCY-NNN` stories here.

## Architectural rules

Same as [the design-system index](../index.md) and [DEC-025](../../../decisions.md). Invariants are validated through the existing visual-regression PNG diffs — not through a new test framework.
