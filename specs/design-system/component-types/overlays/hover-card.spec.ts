/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Overlays (Hover Card)
 *
 * Source: src/presentation/islands/overlays/hover-card-island.tsx
 *         src/presentation/islands/overlays/popover-default-classes.ts
 *           (`computeHoverCardContentClasses`)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt `hover-card` island.
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent
 *                            floating popup surface (`bg-popover`).
 *  - ISLAND-RETHEME   (Q2a)  a `design.colors.popover` override recolors the
 *                            canonical popup surface role (`bg-popover`).
 *
 * `hover-card` is a member of `ISLAND_COMPONENT_TYPES`, so a hover-card-only
 * page emits the hydration bundle on its own (mounts standalone — no host
 * needed). The PreviewCard.Popup renders in a Portal (outside the
 * `[data-island]` marker) and only after the user hovers the trigger.
 *
 * The popup is shadcn/ui's Hover Card content (`data-slot="hover-card-content"`):
 *   - `bg-popover` — defaults paint a real color, recolors via `design.colors.popover`
 *   - `ring-1 ring-foreground/10` — a ring around its edge, and NO border
 *
 * `openDelay: 0` removes the 600ms default hover dwell so the popup opens
 * deterministically under load.
 */

/** The floating surface binds the popover role. */
const POPOVER_TOKENS = ['--color-popover', '--popover'] as const

/**
 * Asserts the element draws NO border: its box equals its client box on both
 * axes. A surface that rings its edge (a box-shadow) instead of bordering it
 * reads zero on both.
 */
async function expectNoDrawnBorder(locator: Locator): Promise<void> {
  const borderBox = await locator.evaluate((el) => {
    const box = el as HTMLElement
    return {
      block: box.offsetHeight - box.clientHeight,
      inline: box.offsetWidth - box.clientWidth,
    }
  })
  expect(borderBox, 'the element draws no border').toEqual({ block: 0, inline: 0 })
}

/**
 * Builds a hover-card-only app schema (the hover-card hydrates the bundle
 * itself). The first child is the trigger (rendered as an `<a>`); the
 * remaining children form the floating panel. `design` is spread in when
 * provided.
 */
function hoverCardAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-hover-card',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'hover-card',
            props: { id: 'hc-card', 'data-testid': 'hc-card' },
            openDelay: 0,
            closeDelay: 0,
            children: [
              {
                // `text` schema's TextElementSchema allows p/span/h1-h6/label/
                // pre/kbd/blockquote/code — NOT 'a'. The hover-card island's
                // PreviewCard.Trigger replaces its default `<a>` with a `<span>`
                // wrapper anyway (see TRIGGER_RENDER in hover-card-island.tsx),
                // so a `span` trigger renders identically + still carries the
                // `#hc-trigger` anchor the spec waits on. `element: 'a'` would be refused by the
                // schema at boot.
                type: 'text',
                element: 'span',
                props: { id: 'hc-trigger' },
                content: 'Jane Doe',
              },
              {
                type: 'text',
                element: 'p',
                content: 'Staff engineer — joined March 2024.',
              },
            ],
          },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the standalone hover-card island to finish hydrating, then open it
 * by hovering the trigger and return the LIVE portal popup locator.
 *
 * The hover-card mounts behind a `React.lazy` + Suspense boundary, so
 * `[data-island-ready]` is set only AFTER the chunk resolves. We combine that
 * marker with the hydrated PreviewCard.Trigger — keyed on the schema-authored
 * `#hc-trigger` anchor INSIDE the island wrapper — rather than a role query,
 * so the wait never resolves on the SSR skeleton. The popup itself renders in
 * a Portal and carries the floating content text, so it is selected by its
 * `hover-card-content` slot and that text.
 */
async function openHoverCard(page: Page) {
  await page
    .locator('[data-island="hover-card"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  // The hydrated trigger is the schema-authored anchor (#hc-trigger) wrapped by
  // PreviewCard.Trigger inside the island marker — hover it to open the card.
  const trigger = page.locator('[data-island="hover-card"] #hc-trigger').first()
  await trigger.waitFor({ state: 'visible', timeout: 15_000 })
  await trigger.hover()
  // The PreviewCard.Popup renders in a Portal as the `hover-card-content`
  // slot, holding the panel text. It draws no arrow.
  const popup = page
    .locator('[data-slot="hover-card-content"]')
    .filter({ hasText: 'Staff engineer — joined March 2024.' })
  await expect(popup).toBeVisible()
  return popup
}

test.describe('US-THEMING-ISLANDS-OVERLAYS-HOVER-CARD: Hover Card Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a styled popup.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-007: zero-config hover-card renders a styled, non-transparent floating popup',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hover-card with NO design tokens set — pure zero-config.
      await startServerWithSchema(hoverCardAppSchema())

      // WHEN: the page renders, the island hydrates, and the user hovers the trigger.
      await page.goto('/')
      const popup = await openHoverCard(page)

      // THEN: the popup surface paints the popover role, so the zero-config
      // floating card is never transparent.
      await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)

      // AND: the card rings its edge rather than bordering it.
      await expectNoDrawnBorder(popup)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): design.colors.popover recolors the popup.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-008: design.colors.popover recolors the hover-card popup surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hover-card with a distinctive author `popover` colour.
      await startServerWithSchema(hoverCardAppSchema({ colors: { popover: '#fef3c7' } }))

      // WHEN: the page renders, the island hydrates, and the user hovers the trigger.
      await page.goto('/')
      const popup = await openHoverCard(page)

      // THEN: the popover role carries the configured amber, and the popup
      // surface paints that role — the author surface intent reached the card.
      await expectTokenValue(popup, POPOVER_TOKENS, '#fef3c7')
      await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)
    }
  )
})

// ============================================================================
// @regression — combined hover-card theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-OVERLAYS-HOVER-CARD: Hover Card Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-HOVER-CARD-REGRESSION: zero-config and author-token hover-card surfaces stay styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-007: zero-config hover-card renders a styled, non-transparent floating popup', async () => {
        await startServerWithSchema(hoverCardAppSchema())
        await page.goto('/')
        const popup = await openHoverCard(page)
        await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)
        await expectNoDrawnBorder(popup)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-OVERLAYS-008: design.colors.popover recolors the hover-card popup surface', async () => {
        await startServerWithSchema(hoverCardAppSchema({ colors: { popover: '#fef3c7' } }))
        await page.goto('/')
        const popup = await openHoverCard(page)
        await expectTokenValue(popup, POPOVER_TOKENS, '#fef3c7')
        await expectTokenBound(popup, 'background-color', POPOVER_TOKENS)
      })
    }
  )
})
