/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared dark-mode toggle helper for the `specs/design-system/` tier.
 *
 * Why a class toggle and not `page.emulateMedia({ colorScheme: 'dark' })`:
 *
 *   Sovrium's V1 token cascade is keyed exclusively off `.dark` (live runtime
 *   toggle) and `[data-theme='dark']` (v1 authored convention) in
 *   `src/infrastructure/css/theme/default-theme-layer.ts` —
 *   `:where(.dark, [data-theme='dark'])`. There is NO
 *   `@media (prefers-color-scheme: dark)` arm. So `page.emulateMedia` produces
 *   no visual change and the resulting light/dark snapshot pairs are
 *   byte-identical. The class toggle is the only correct way to drive the
 *   cascade in a Playwright spec.
 *
 * Mirror of the runtime toggle performed by
 * `src/presentation/islands/command/command-island.tsx`
 * (the live app uses the same `.dark` class on `<html>`).
 */
import type { Page } from '@playwright/test'

/**
 * Toggle the `.dark` class and resolve once the colour change has SETTLED.
 *
 * Shadcn recipes carry `transition-*` utilities (the badge ships
 * `transition-all`), so flipping the token cascade starts a CSS transition on
 * every such element. A computed colour read right after the toggle returns a
 * mid-transition value: a chip reads `rgb(237,237,237)` on its way to
 * `rgb(245,245,245)`, and a comparison between two chips fails or passes on
 * timing. So the toggle waits for the transitions it started.
 *
 * `document.getAnimations()` flushes pending style first, so the transitions
 * the toggle triggered are already listed. Only `CSSTransition`s are awaited:
 * an infinite `animate-*` (a spinner, a pulsing skeleton) never finishes, and
 * a transition cancelled by a later style change rejects its `finished`.
 *
 * The wait repeats until no transition is left, because they CHAIN: a badge's
 * text colour inherits from its cell, so it only changes, and starts its own
 * `transition-all`, once the cell's transition has ended. The bound stops a
 * page that keeps re-triggering transitions from hanging the helper.
 */
export const setDarkMode = (page: Page, enabled: boolean): Promise<void> =>
  page.evaluate(async (on) => {
    if (on) {
      document.documentElement.classList.add('dark')
    } else {
      document.documentElement.classList.remove('dark')
    }
    for (let round = 0; round < 20; round += 1) {
      const running = document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
      if (running.length === 0) return
      await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)))
    }
  }, enabled)
