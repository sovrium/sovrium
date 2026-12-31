/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test } from '@/specs/fixtures'
import { expectTokenBound, expectTokenValue } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design-System Theming Guarantees — Navigation (Scroll Area)
 *
 * Source: src/presentation/islands/scroll-area-island.tsx
 *         src/presentation/islands/scroll-area-default-classes.ts
 *           (`computeScrollAreaThumbClasses` → `bg-[var(--sv-border-strong)]`)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * These lock the cross-cutting styling guarantees for the prebuilt `scroll-area` island.
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent
 *                            scrollbar thumb (`bg-border-strong`).
 *  - ISLAND-RETHEME   (Q2a)  a `design.colors.border` override recolors the
 *                            canonical thumb role (`--sv-border-strong` derives
 *                            from the author `border` token).
 *
 * `scroll-area` is hosted alongside a `select`, and hydrates in the context it appears. The select
 * host is never asserted.
 *
 * The scrollbar thumb (`<ScrollArea.Thumb>`) carries `bg-border-strong`. The
 * scrollbar TRACK is `opacity-0` at rest (it fades in on hover/scroll), but
 * `backgroundColor` is computed independently of `opacity`, so the thumb's
 * resolved color is assertable without forcing the hover state. The schema
 * provides tall content so a real (overflowing) scrollbar thumb exists.
 */

/** The scrollbar thumb binds the strong-border role. */
const BORDER_STRONG_TOKENS = ['--color-border-strong', '--sv-border-strong'] as const

/** A minimal `select` host that triggers island-bundle injection on the page. */
const SELECT_HOST = {
  type: 'select',
  props: { id: 'sa-host-select', 'data-testid': 'sa-host-select', label: 'Host' },
  options: [
    { label: 'Alpha', value: 'alpha' },
    { label: 'Beta', value: 'beta' },
  ],
  defaultValue: 'alpha',
} as const

/**
 * Builds a single scroll-area page hosted alongside the select bundle trigger.
 * The scroll-area is constrained to 60px tall with 8 paragraphs of content so
 * the inner content reliably overflows the viewport on the dedicated Linux
 * runner — Base UI's `<ScrollArea.Scrollbar>` only attaches when content
 * exceeds the visible area, so without forced overflow the thumb never
 * renders and the spec times out. `design` is spread in when provided.
 */
function scrollAreaWithHostSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-scroll-area',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'scroll-area',
            props: { id: 'sa-area', 'data-testid': 'sa-area' },
            scrollAreaHeight: '60px',
            scrollOrientation: 'vertical',
            children: [
              { type: 'text', element: 'p', content: 'Line 1 — release notes paragraph one.' },
              { type: 'text', element: 'p', content: 'Line 2 — release notes paragraph two.' },
              { type: 'text', element: 'p', content: 'Line 3 — release notes paragraph three.' },
              { type: 'text', element: 'p', content: 'Line 4 — release notes paragraph four.' },
              { type: 'text', element: 'p', content: 'Line 5 — release notes paragraph five.' },
              { type: 'text', element: 'p', content: 'Line 6 — release notes paragraph six.' },
              { type: 'text', element: 'p', content: 'Line 7 — release notes paragraph seven.' },
              { type: 'text', element: 'p', content: 'Line 8 — release notes paragraph eight.' },
            ],
          },
          { ...SELECT_HOST },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the hosted scroll-area island to hydrate and return the LIVE thumb
 * locator.
 *
 * The scroll-area mounts behind a `React.lazy` + Suspense boundary, so
 * `[data-island-ready]` is set only after the chunk resolves. We combine that
 * marker with the hydrated Base UI scrollbar — keyed on the literal
 * `[role="scrollbar"]` attribute INSIDE the island wrapper (Base UI's
 * `<ScrollArea.Scrollbar>` ships `role="scrollbar"`; the SSR placeholder is a
 * plain `overflow:auto` div with NO scrollbar element) — rather than a role
 * helper that could resolve the native overflow skeleton. The thumb is the
 * `<ScrollArea.Thumb>` child carrying `bg-border-strong`.
 */
async function waitForScrollAreaThumb(page: Page) {
  await page
    .locator('[data-island="scroll-area"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  await page
    .locator('[data-island="scroll-area"] [role="scrollbar"]')
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  // The thumb is Base UI's `<ScrollArea.Thumb>`, the one element inside the
  // scrollbar carrying the scrollbar's `data-orientation` state.
  const thumb = page
    .locator('[data-island="scroll-area"] [role="scrollbar"] [data-orientation]')
    .first()
  await thumb.waitFor({ state: 'attached', timeout: 15_000 })
  return thumb
}

test.describe('US-THEMING-ISLANDS-NAVIGATION-SCROLL-AREA: Scroll Area Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a styled thumb.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-007: zero-config scroll-area renders a styled, non-transparent scrollbar thumb',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted scroll-area with NO design tokens set — pure zero-config.
      await startServerWithSchema(scrollAreaWithHostSchema())

      // WHEN: the page renders and the hosted scroll-area island hydrates.
      await page.goto('/')
      const thumb = await waitForScrollAreaThumb(page)

      // THEN: the scrollbar thumb paints the strong-border role (the styled
      // custom-scrollbar affordance), never a transparent hole.
      await expectTokenBound(thumb, 'background-color', BORDER_STRONG_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): design.colors.border recolors the thumb.
  //
  // The thumb tone flows through `--sv-border-strong`, which derives from the
  // author `border` token. The default-theme layer registers `border-strong` as
  // a darker step of `border`; an explicit `design.colors.border` recolor shifts
  // both. We assert the thumb paints the strong-border role once the author token is applied.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-008: design.colors.border recolors the scroll-area thumb tone',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted scroll-area with a distinctive author `border` token.
      await startServerWithSchema(scrollAreaWithHostSchema({ colors: { border: '#dc2626' } }))

      // WHEN: the page renders and the hosted scroll-area island hydrates.
      await page.goto('/')
      const thumb = await waitForScrollAreaThumb(page)

      // THEN: an authored `border` with no authored `border-strong` is carried
      // onto the strong-border role, and the thumb paints that role — the author
      // surface intent reached the custom scrollbar.
      await expectTokenValue(thumb, BORDER_STRONG_TOKENS, '#dc2626')
      await expectTokenBound(thumb, 'background-color', BORDER_STRONG_TOKENS)
    }
  )
})

// ============================================================================
// @regression — combined scroll-area theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-NAVIGATION-SCROLL-AREA: Scroll Area Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-SCROLL-AREA-REGRESSION: zero-config and author-token scroll-area thumb stays styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-007: zero-config scroll-area renders a styled, non-transparent scrollbar thumb', async () => {
        await startServerWithSchema(scrollAreaWithHostSchema())
        await page.goto('/')
        const thumb = await waitForScrollAreaThumb(page)
        await expectTokenBound(thumb, 'background-color', BORDER_STRONG_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-008: design.colors.border recolors the scroll-area thumb tone', async () => {
        await startServerWithSchema(scrollAreaWithHostSchema({ colors: { border: '#dc2626' } }))
        await page.goto('/')
        const thumb = await waitForScrollAreaThumb(page)
        await expectTokenValue(thumb, BORDER_STRONG_TOKENS, '#dc2626')
        await expectTokenBound(thumb, 'background-color', BORDER_STRONG_TOKENS)
      })
    }
  )
})
