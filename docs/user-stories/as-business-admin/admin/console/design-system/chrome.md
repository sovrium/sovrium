# Design System Chrome — What Follows the Reader, and What a Narrow Window Gives Up

> **Feature Area**: Native Admin Dashboard — the shell every page of the design-system console is drawn inside
> **Schema**: `src/admin/config/components/console-shell.ts` (the shared chrome, the `console-shell` template); the breakpoints it reads come from the default design, generated from the pinned shadcn registry snapshot
> **E2E Specs**: `specs/admin/console/design-system/chrome.spec.ts`
> **Decision**: ADR-022 amendment A2 (read-only bound), ADR-024 (restraint as the design default)

---

## Overview

The design-system console is a section of six pages drawn inside one shell: a sidebar, a top bar carrying the breadcrumb and the scheme toggle, a main column, and — on the pages long enough to need one — a rail down the right.

Two properties of that shell are behaviour a reader meets on every page. `console.md` owns the section's information architecture — which pages exist, how they are reached, what they may not do. Each page's own file owns what that page says. This one owns **how the shell behaves while a reader uses it**.

**Specs**: `specs/admin/console/design-system/chrome.spec.ts`

---

## US-ADMIN-CONSOLE-DESIGN-SYSTEM-CHROME: The Console Chrome Follows the Reader, and Gives Up the Rail First

**As a** Sovrium operator reading a long page of my design system,
**I want to** keep the breadcrumb, the scheme toggle and the page index in front of me as I scroll, and to keep the page readable when my window is narrow,
**so that** I can move around a several-thousand-pixel page without scrolling back to the top for its controls, and read it on a laptop or a phone without panning sideways.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DESIGN-SYSTEM-120               | The top bar and the rail stay with the reader as a long page scrolls, the rail offset below the bar rather than under it | ✅     |
| ADMIN-DESIGN-SYSTEM-121               | The rail is dropped below `xl` rather than wrapped, and no page pans sideways at 375, 768, 1280 or 1440                  | ✅     |
| ADMIN-DESIGN-SYSTEM-CHROME-REGRESSION | An operator scrolls a long console page and narrows the window to a phone                                                | ✅     |

### Implementation References

- **Source**: `src/admin/config/components/console-shell.ts` — the `console-shell` template, the shared chrome the six pages and every type page are wrapped in.
- **The rail is 210px beside a 1024px body and a 256px sidebar, at 1440px.** There is no room for it below `xl`, which is why the breakpoint is a decision rather than a preference: a build that let it wrap would push the body into a ~200px gutter instead of dropping the rail.

## Why these are criteria and not taste

Both are the kind of property that is lost SILENTLY in a restyle, and neither shows up in any other assertion in this directory.

A `position: sticky` that becomes `position: relative` still renders the bar, in the right place, with the right contents — every existing assertion about the breadcrumb, the scheme toggle and the page title stays green, and the reader loses the controls the moment they scroll. A rail that overflows off-screen at 768px is still in the DOM, still has its entries, and still resolves every anchor `-046` and `-112` check.

## The measurements, and why they are measurements

Neither claim can be pinned by picture: a screenshot of a scrolled page proves the bar is drawn at the top, not that it **stayed** there, which is the entire claim.

`-120` therefore reads three things a picture cannot give:

1. **The computed `position`.** At scroll offset 0 a static bar and a sticky one are in exactly the same place, so the style has to be read directly.
2. **The rail's `top` against the bar's HEIGHT.** Two sticky elements sharing an offset overlap: the rail would slide behind the bar and its first entries would be unreadable precisely when a reader is using it. The offset is asserted as _at least_ the bar's height rather than as a literal, because the number is a consequence of the bar's own size and pinning the literal would fail on a legitimate change to the bar.
3. **The bounding boxes after a real scroll** — the OUTCOME the two computed styles predict, which is what a reader actually gets.

**The positive control is what makes any of it mean something.** A page shorter than the viewport does not scroll, so "still visible after scrolling" is true of a static bar too. `-120` asserts that the last region starts below the fold BEFORE it scrolls, and that the first region has left the viewport AFTER — on a page that failed to grow, `scrollIntoViewIfNeeded` is a no-op and every assertion after it passes for the wrong reason.

Foundations is the page both criteria are read on: it is the longest in the section, seven regions over several thousand pixels.

## The four widths, and the one assertion that is not about the rail

375 and 768 are the two the console's own Foundations page draws as breakpoints; 1280 is `xl`, the threshold the rail is gated on; 1440 is a common desktop width.

The rail is asserted by VISIBILITY rather than by presence in the DOM. `xl:block` on an element that is `hidden` below the breakpoint leaves it in the tree, and a `toHaveCount(0)` assertion would force the implementation to render two different trees for one page. What matters to a reader is whether it takes room on screen.

The second clause at every width is the one the visibility check cannot make: **nothing pans sideways**. That is the failure a dropped rail exists to prevent, and it is invisible to a visibility check — a rail that stayed would not disappear, it would push the body off the right edge and leave the reader panning. A 2px tolerance, because a sub-pixel layout rounding is not a horizontal scroll and a strict comparison makes the assertion flaky rather than strict.

## Not specified here

- **Which pages carry a rail at all** — `-074` (Foundations), `-082` (Components), `-087` (Brand), `-112` (UI kit) and `-096` (type pages) each decide membership for their own page. This file asserts how a rail BEHAVES once a page has one.
- **What the rail's entries are and whether they resolve** — `-046` and `-116` in [`console.md`](console.md).
- **The scheme toggle in the top bar** — `-073` in [`foundations.md`](foundations.md) owns the control; this file only asserts the bar it sits in stays on screen.
- **The read-only bound** — `-003` in [`console.md`](console.md) sweeps every console page, this shell included.
