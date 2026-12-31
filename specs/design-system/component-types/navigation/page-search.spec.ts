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
 * E2E Tests for Design-System Theming Guarantees — Navigation (Page Search)
 *
 * Source: src/presentation/islands/search/page-search-island.tsx
 *           (live panel; inline styles referencing `var(--color-X, fallback)` —
 *            input border = `var(--color-border, …)`, panel surface =
 *            `var(--color-background-raised, …)`, excerpt =
 *            `var(--color-foreground-muted, …)`)
 *         src/presentation/render/elements/
 *           interactive-renderers.tsx (`renderPageSearch` → SSR marker
 *           `data-island="search-input"`)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * The island's inline styles read the design system's CSS variables with literal fallbacks. These
 * specs lock the cross-cutting styling guarantees for the prebuilt `page-search` island.
 *
 *  - ISLAND-DEFAULTS         zero-config renders a styled, non-transparent
 *                            search input border AND, once a query matches, a
 *                            styled results panel surface.
 *  - ISLAND-RETHEME   (Q2a)  a `design.colors.border` override recolors the
 *                            search-input border (the inline
 *                            `var(--color-border, …)` resolves to the author
 *                            token).
 *
 * The component under test is `search-input` with `scope: 'page'`. Only the `page` scope hydrates
 * an island at all; a box that publishes on a channel narrows the data components subscribed to it
 * and mounts nothing of its own. The island FILE is named `page-search`, but its REGISTRY KEY —
 * and therefore the SSR marker — is `search-input`, which is why every selector below reads
 * `[data-island="search-input"]`.
 *
 * The island hydrates the SSR `<input type="search">` rendered by
 * `renderPageSearch` into a live results panel. Both the SSR shell input AND the
 * hydrated island input share the `input[type="search"]` shape, so the
 * hydration wait must NEVER key on a bare `input[type="search"]` query — it
 * gates on `[data-island="search-input"][data-island-ready]` COMBINED with the
 * hydrated input's `aria-autocomplete="list"` attribute. The SSR shell input
 * (which only carries `type`/`placeholder`/`aria-label`/`className`) does NOT
 * set `aria-autocomplete`, so this selector resolves ONLY against the live
 * hydrated input.
 *
 * Results-panel coverage: the build-time `/sovrium-search/index.json` is seeded
 * simply by declaring extra public pages whose bodies contain unique tokens
 * (the build crawler indexes them automatically). Typing a token opens the
 * `role="listbox"` panel, whose surface is `var(--color-background-raised, …)`.
 */

/**
 * Asserts the element actually draws a border. Every element paints its border
 * colour in the border role whether or not it has a border, so a colour read
 * alone cannot tell a bordered surface from a borderless one: the box can.
 */
async function expectDrawnBorder(locator: Locator): Promise<void> {
  const borderBox = await locator.evaluate(
    (el) => (el as HTMLElement).offsetHeight - (el as HTMLElement).clientHeight
  )
  expect(borderBox, 'the element draws a border').toBeGreaterThan(0)
}

/** Asserts the element draws no border of its own (the input group around it does). */
async function expectNoDrawnBorder(locator: Locator): Promise<void> {
  const borderBox = await locator.evaluate(
    (el) => (el as HTMLElement).offsetHeight - (el as HTMLElement).clientHeight
  )
  expect(borderBox, 'the element draws no border of its own').toBe(0)
}

/**
 * The input group's edge binds the input role, as every shadcn/ui field draws
 * it; the search input inside the group draws no border of its own.
 */
const INPUT_TOKENS = ['--color-input'] as const

/** The results list sits on the popover surface, as a shadcn/ui popover does. */
const POPOVER_TOKENS = ['--color-popover', '--popover'] as const

const KIWI_TOKEN = 'KIWI_TOKEN_DESIGN_SYSTEM_001'

const SEARCH_ISLAND = '[data-island="search-input"]'
const HYDRATED_INPUT = `${SEARCH_ISLAND} input[type="search"][aria-autocomplete="list"]`
const RESULTS_PANEL = `${SEARCH_ISLAND} [role="listbox"]`
const INPUT_GROUP = `${SEARCH_ISLAND} [data-slot="input-group"]`

/**
 * Builds a page-search app schema. A home page hosts a `search-input` with
 * `scope: 'page'` — the scope that reads the prebuilt index and is therefore
 * also the activation gate that makes the build emit one at all;
 * an extra public `kiwi` page carries a unique body token so the
 * build-time search index has at least one matching document (drives the
 * results-panel surface assertion). `design` is spread in when provided.
 */
function pageSearchAppSchema(design?: Record<string, unknown>) {
  return {
    name: 'island-theming-page-search',
    ...(design ? { design } : {}),
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'search-input',
            scope: 'page',
            placeholder: 'Search the site...',
            maxResults: 10,
          },
        ],
      },
      {
        id: '2',
        name: 'kiwi',
        path: '/kiwi',
        components: [
          { type: 'text', element: 'h1', content: 'Kiwi fruit guide' },
          { type: 'text', element: 'p', content: `Detailed notes on ${KIWI_TOKEN} fruit.` },
        ],
      },
    ],
  } as const
}

/**
 * Wait for the page-search island to hydrate and return the LIVE input locator.
 *
 * The island mounts client-side and swaps the SSR shell input for its own
 * inline-styled live input. We combine the `[data-island-ready]` marker with the
 * hydrated input keyed on `aria-autocomplete="list"` — an attribute present
 * ONLY on the hydrated island input, never the SSR shell — so the wait targets
 * the live theme-aware input specifically.
 */
async function waitForPageSearchInput(page: Page) {
  await page
    .locator(`${SEARCH_ISLAND}[data-island-ready]`)
    .first()
    .waitFor({ state: 'attached', timeout: 15_000 })
  const input = page.locator(HYDRATED_INPUT).first()
  await input.waitFor({ state: 'visible', timeout: 15_000 })
  return input
}

test.describe('US-THEMING-ISLANDS-NAVIGATION-PAGE-SEARCH: Page Search Theming Guarantees', () => {
  // ==========================================================================
  // CONTRACT 1 — ISLAND-DEFAULTS: zero-config renders a styled input + panel.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-009: zero-config page-scoped search-input draws its border on the input group in the input role and its results list on the popover surface',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page-search host (plus one indexed page) with NO design tokens set.
      await startServerWithSchema(pageSearchAppSchema())

      // WHEN: the page renders and the page-search island hydrates.
      await page.goto('/')
      const input = await waitForPageSearchInput(page)

      // THEN: the input group draws the border, in the input role — the
      // styled search affordance — and the input inside it draws none.
      const group = page.locator(INPUT_GROUP).first()
      await expectTokenBound(group, 'border-top-color', INPUT_TOKENS)
      await expectDrawnBorder(group)
      await expectNoDrawnBorder(input)

      // AND: typing the indexed token opens the results list on the popover
      // surface — the styled dropdown affordance, never a transparent hole.
      await input.fill(KIWI_TOKEN)
      const panel = page.locator(RESULTS_PANEL).first()
      await panel.waitFor({ state: 'visible', timeout: 15_000 })
      await expectTokenBound(panel, 'background-color', POPOVER_TOKENS)
    }
  )

  // ==========================================================================
  // CONTRACT 2 — ISLAND-RETHEME (Q2a): design.colors.border recolors the input.
  //
  // The hydrated input border is inline `1px solid var(--color-border, …)`, so
  // an explicit `design.colors.border` override resolves the variable to the
  // author token — the border becomes the exact configured rgb.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-010: design.colors.input recolors the page-scoped search-input group border',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page-search host with a distinctive author `input` token.
      await startServerWithSchema(pageSearchAppSchema({ colors: { input: '#dc2626' } }))

      // WHEN: the page renders and the page-search island hydrates.
      await page.goto('/')
      await waitForPageSearchInput(page)

      // THEN: the input role carries the configured red, and the input group's
      // border paints it — the author input token reached the live field chrome.
      const group = page.locator(INPUT_GROUP).first()
      await expectTokenValue(group, INPUT_TOKENS, '#dc2626')
      await expectTokenBound(group, 'border-top-color', INPUT_TOKENS)
      await expectDrawnBorder(group)
    }
  )

  // ==========================================================================
  // CONTRACT 3 — ANATOMY: the page search names its parts as shadcn/ui does.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-011: the page-scoped search-input names its parts, an input group with a search glyph at its start and a results list whose rows keep the option role',
    { tag: ['@spec', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page-search host and one indexed page about kiwi fruit
      await startServerWithSchema(pageSearchAppSchema())

      // WHEN: the page renders and the page-search island hydrates
      await page.goto('/')
      const input = await waitForPageSearchInput(page)

      // THEN: the island names itself, and its field is one input group
      const root = page.locator(SEARCH_ISLAND).first()
      await expect(root).toHaveAttribute('data-slot', 'search-input')
      const group = root.locator('[data-slot="input-group"]')
      await expect(group).toHaveCount(1)

      // AND: a search glyph sits in an addon at the group's start, hidden from assistive technology
      const addon = group.locator('[data-slot="input-group-addon"][data-align="inline-start"]')
      await expect(addon.locator('svg[aria-hidden="true"]')).toHaveCount(1)

      // AND: the search input is the group's control and keeps its combobox wiring
      await expect(input).toHaveAttribute('data-slot', 'input-group-control')
      await expect(input).toHaveAttribute('type', 'search')
      await expect(input).toHaveAccessibleName('Search the site...')
      await expect(input).toHaveAttribute('aria-expanded', 'false')

      // WHEN: the visitor types the indexed token
      await input.fill(KIWI_TOKEN)

      // THEN: the results list is a named part, and each result a named row keeping the option role
      const results = root.locator('[data-slot="search-input-results"]')
      await expect(results).toBeVisible()
      await expect(results).toHaveAttribute('role', 'listbox')
      const item = results.locator('[data-slot="search-input-item"]').first()
      await expect(item).toHaveAttribute('role', 'option')
      await expect(item).toContainText('Kiwi fruit guide')
      await expect(input).toHaveAttribute('aria-expanded', 'true')

      // WHEN: the visitor presses Escape
      await input.press('Escape')

      // THEN: the list closes
      await expect(results).toBeHidden()
    }
  )
})

// ============================================================================
// @regression — combined page-search theming workflow.
// Consolidates every @spec contract in this file as a test.step() section.
// ============================================================================

test.describe('US-THEMING-ISLANDS-NAVIGATION-PAGE-SEARCH: Page Search Theming Regression', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-PAGE-SEARCH-REGRESSION: zero-config and author-token page-search chrome stays styled',
    { tag: ['@regression', '@domain:theme'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-009: zero-config page-scoped search-input draws its border on the input group in the input role and its results list on the popover surface', async () => {
        await startServerWithSchema(pageSearchAppSchema())
        await page.goto('/')
        const input = await waitForPageSearchInput(page)
        const group = page.locator(INPUT_GROUP).first()
        await expectTokenBound(group, 'border-top-color', INPUT_TOKENS)
        await expectDrawnBorder(group)
        await expectNoDrawnBorder(input)
        await input.fill(KIWI_TOKEN)
        const panel = page.locator(RESULTS_PANEL).first()
        await panel.waitFor({ state: 'visible', timeout: 15_000 })
        await expectTokenBound(panel, 'background-color', POPOVER_TOKENS)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-011: the input group, its search glyph and the result rows are named parts', async () => {
        const root = page.locator(SEARCH_ISLAND).first()
        await expect(root).toHaveAttribute('data-slot', 'search-input')
        await expect(
          root.locator('[data-slot="input-group-addon"][data-align="inline-start"] svg')
        ).toHaveCount(1)
        await expect(page.locator(HYDRATED_INPUT).first()).toHaveAttribute(
          'data-slot',
          'input-group-control'
        )
        await expect(
          root.locator('[data-slot="search-input-results"] [data-slot="search-input-item"]').first()
        ).toHaveAttribute('role', 'option')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-NAVIGATION-010: design.colors.input recolors the page-scoped search-input group border', async () => {
        await startServerWithSchema(pageSearchAppSchema({ colors: { input: '#dc2626' } }))
        await page.goto('/')
        await waitForPageSearchInput(page)
        const group = page.locator(INPUT_GROUP).first()
        await expectTokenValue(group, INPUT_TOKENS, '#dc2626')
        await expectTokenBound(group, 'border-top-color', INPUT_TOKENS)
        await expectDrawnBorder(group)
      })
    }
  )
})
