/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { expectTokenBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Public-pages Search — Interactive search results
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-009
 *
 * The page-search client island turns the input drawn by `renderPageSearch` into a live results
 * panel:
 *
 *   - The SSR marker becomes `data-island="search-input"` with serialized
 *     props (placeholder, maxResults) in `data-island-props`.
 *   - The island fetches `/sovrium-search/index.json` once, matches user
 *     input against the indexed corpus (shared matcher logic with the
 *     vanilla-JS runtime), and renders a `role="listbox"` panel.
 *   - Each result is a `role="option"` with a navigable URL.
 *   - Pressing Escape or clearing the input collapses the panel.
 *   - The schema's `maxResults` caps the number of rendered items.
 *
 * The island is `src/presentation/islands/search/page-search-island.tsx`, registered as
 * `'search-input'` in `island-registry.ts` and lazily loaded, with its matcher and state machine
 * split out beside it as `src/presentation/islands/search/page-search-*.ts`. `renderPageSearch`
 * emits the island marker.
 *
 * The registry key follows the component type, so the SSR marker is `data-island="search-input"`.
 * Only `scope: 'page'` reaches this island at all — a box that publishes on a channel narrows the
 * data components subscribed to it and mounts nothing of its own.
 */

const SEARCH_ISLAND = '[data-island="search-input"]'
const SEARCH_INPUT = `${SEARCH_ISLAND} input[type="search"]`
const RESULTS_PANEL = `${SEARCH_ISLAND} [role="listbox"]`
const RESULT_OPTION = `${SEARCH_ISLAND} [role="option"]`

/** The muted ink, `--color-*` theme variable first and the shadcn variable as fallback. */
const MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const

// Unique body tokens — used to disambiguate matches across the corpus.
const BANANA_TOKEN = 'BANANA_TOKEN_RESULTS_001'
const MANGO_TOKEN = 'MANGO_TOKEN_RESULTS_002'
const PAPAYA_TOKEN = 'PAPAYA_TOKEN_RESULTS_003'
const KIWI_TOKEN = 'KIWI_TOKEN_RESULTS_004'
const LYCHEE_TOKEN = 'LYCHEE_TOKEN_RESULTS_005'
const GUAVA_TOKEN = 'GUAVA_TOKEN_RESULTS_006'

test.describe('US-PAGES-PUBLIC-SEARCH-009: Interactive search results', () => {
  test(
    'APP-PUBLIC-SEARCH-RESULTS-001: typing a body token opens a results panel with at least one match',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a site with a page-scoped `search-input` component on home and two public pages
      // whose bodies contain unique tokens
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [
              { type: 'search-input', scope: 'page', placeholder: 'Search the site...' },
            ],
          },
          {
            id: 'banana',
            name: 'banana',
            path: '/banana',
            components: [
              { type: 'text', element: 'h1', content: 'Banana fruit guide' },
              { type: 'text', element: 'p', content: `Detailed notes on ${BANANA_TOKEN} fruit.` },
            ],
          },
          {
            id: 'mango',
            name: 'mango',
            path: '/mango',
            components: [
              { type: 'text', element: 'h1', content: 'Mango fruit guide' },
              { type: 'text', element: 'p', content: `Detailed notes on ${MANGO_TOKEN} fruit.` },
            ],
          },
        ],
      })

      // WHEN: the visitor lands on home, waits for hydration, and types the body token
      await page.goto('/')
      await waitForIslandReady(page, SEARCH_ISLAND)
      await page.locator(SEARCH_INPUT).fill(BANANA_TOKEN)

      // THEN: the results panel becomes visible with at least one matching result
      await expect(page.locator(RESULTS_PANEL)).toBeVisible()
      await expect(page.locator(RESULT_OPTION)).toHaveCount(1)
      await expect(page.locator(RESULT_OPTION).first()).toContainText(/banana/i)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-RESULTS-002: result item exposes the page title and an excerpt of body content',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a public page with a distinctive <h1> and body token
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'search-input', scope: 'page' }],
          },
          {
            id: 'mango',
            name: 'mango',
            path: '/mango',
            components: [
              { type: 'text', element: 'h1', content: 'Mango cultivation guide' },
              {
                type: 'text',
                element: 'p',
                content: `Comprehensive overview of ${MANGO_TOKEN} harvesting.`,
              },
            ],
          },
        ],
      })

      // WHEN: the visitor types the body token
      await page.goto('/')
      await waitForIslandReady(page, SEARCH_ISLAND)
      await page.locator(SEARCH_INPUT).fill(MANGO_TOKEN)

      // THEN: the result shows the <h1>-derived title AND an excerpt with the body text
      const firstResult = page.locator(RESULT_OPTION).first()
      await expect(firstResult).toContainText('Mango cultivation guide')
      await expect(firstResult).toContainText(MANGO_TOKEN)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-RESULTS-003: clicking a result navigates to that page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a public target page with a unique body token
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'search-input', scope: 'page' }],
          },
          {
            id: 'papaya',
            name: 'papaya',
            path: '/papaya',
            components: [
              { type: 'text', element: 'h1', content: 'Papaya field notes' },
              { type: 'text', element: 'p', content: `Botanical reference for ${PAPAYA_TOKEN}.` },
            ],
          },
        ],
      })

      // WHEN: the visitor searches for the token and clicks the first result
      await page.goto('/')
      await waitForIslandReady(page, SEARCH_ISLAND)
      await page.locator(SEARCH_INPUT).fill(PAPAYA_TOKEN)
      await expect(page.locator(RESULT_OPTION).first()).toBeVisible()
      await page.locator(RESULT_OPTION).first().click()

      // THEN: the browser navigates to the target page's URL
      await expect(page).toHaveURL(/\/papaya$/)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-RESULTS-004: pressing Escape hides the results panel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a public page indexed under a unique body token
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'search-input', scope: 'page' }],
          },
          {
            id: 'kiwi',
            name: 'kiwi',
            path: '/kiwi',
            components: [
              { type: 'text', element: 'h1', content: 'Kiwi growing tips' },
              { type: 'text', element: 'p', content: `Climate guidance for ${KIWI_TOKEN}.` },
            ],
          },
        ],
      })

      // WHEN: the visitor types a matching query, then presses Escape
      await page.goto('/')
      await waitForIslandReady(page, SEARCH_ISLAND)
      const input = page.locator(SEARCH_INPUT)
      await input.fill(KIWI_TOKEN)
      await expect(page.locator(RESULTS_PANEL)).toBeVisible()
      await input.press('Escape')

      // THEN: the results panel is hidden / detached
      await expect(page.locator(RESULTS_PANEL)).toBeHidden()
    }
  )

  test(
    'APP-PUBLIC-SEARCH-RESULTS-005: maxResults caps the rendered result count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page-scoped `search-input` configured with maxResults=3 and FIVE public pages
      // that all share a common body token
      const sharedToken = LYCHEE_TOKEN
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'search-input', scope: 'page', maxResults: 3 }],
          },
          ...Array.from({ length: 5 }, (_, i) => ({
            id: `fruit-${i + 1}`,
            name: `fruit-${i + 1}`,
            path: `/fruit-${i + 1}`,
            components: [
              { type: 'text' as const, element: 'h1' as const, content: `Fruit page ${i + 1}` },
              {
                type: 'text' as const,
                element: 'p' as const,
                content: `Encyclopedia entry mentioning ${sharedToken} on page ${i + 1}.`,
              },
            ],
          })),
        ],
      })

      // WHEN: the visitor searches for the shared token (matches all 5 pages)
      await page.goto('/')
      await waitForIslandReady(page, SEARCH_ISLAND)
      await page.locator(SEARCH_INPUT).fill(sharedToken)

      // THEN: exactly 3 result items render — no more, no less
      await expect(page.locator(RESULT_OPTION)).toHaveCount(3)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  // Waits on the search input's shadcn/ui anatomy (the `search-input-*` parts), in which the empty
  // line is drawn; pinned until that anatomy is there.
  test.fixme(
    'APP-PUBLIC-SEARCH-RESULTS-006: a query no page matches opens the results panel on one muted line naming the query, and offers no result',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a site whose only indexed page is about lychees
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [
              { type: 'search-input', scope: 'page', placeholder: 'Search the site...' },
            ],
          },
          {
            id: 'lychee',
            name: 'lychee',
            path: '/lychee',
            components: [
              { type: 'text', element: 'h1', content: 'Lychee season notes' },
              { type: 'text', element: 'p', content: `Harvest calendar for ${LYCHEE_TOKEN}.` },
            ],
          },
        ],
      })

      // WHEN: the visitor types a word no page holds
      await page.goto('/')
      await waitForIslandReady(page, SEARCH_ISLAND)
      await page.locator(SEARCH_INPUT).fill('zeppelin')

      // THEN: the panel opens on one line that names the query, and no option
      const empty = page.locator(`${SEARCH_ISLAND} [data-slot="search-input-empty"]`)
      await expect(empty).toBeVisible()
      await expect(empty).toContainText('zeppelin')
      await expect(page.locator(RESULT_OPTION)).toHaveCount(0)

      // AND: the line is written in the muted foreground
      await expectTokenBound(empty, 'color', MUTED_FOREGROUND)

      // WHEN: the visitor corrects the query to a word the lychee page holds
      await page.locator(SEARCH_INPUT).fill(LYCHEE_TOKEN)

      // THEN: the line gives way to the match
      await expect(page.locator(RESULT_OPTION)).toHaveCount(1)
      await expect(empty).toHaveCount(0)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-RESULTS-REGRESSION: full type → results → click → navigation flow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a 3-page site with a page-scoped `search-input` component and two indexed
      // public pages whose bodies carry distinct unique tokens
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [
              { type: 'search-input', scope: 'page', placeholder: 'Search...', maxResults: 5 },
            ],
          },
          {
            id: 'guava',
            name: 'guava',
            path: '/guava',
            components: [
              { type: 'text', element: 'h1', content: 'Guava harvest manual' },
              { type: 'text', element: 'p', content: `Field reference for ${GUAVA_TOKEN}.` },
            ],
          },
          {
            id: 'banana',
            name: 'banana',
            path: '/banana',
            components: [
              { type: 'text', element: 'h1', content: 'Banana orchard guide' },
              { type: 'text', element: 'p', content: `Reference for ${BANANA_TOKEN}.` },
            ],
          },
        ],
      })

      await test.step('APP-PUBLIC-SEARCH-RESULTS-001: typing opens a results panel with at least one match', async () => {
        await page.goto('/')
        await waitForIslandReady(page, SEARCH_ISLAND)
        await page.locator(SEARCH_INPUT).fill(GUAVA_TOKEN)
        await expect(page.locator(RESULTS_PANEL)).toBeVisible()
        await expect(page.locator(RESULT_OPTION).first()).toBeVisible()
      })

      await test.step('APP-PUBLIC-SEARCH-RESULTS-002: result item shows the <h1> title and a body excerpt', async () => {
        const firstResult = page.locator(RESULT_OPTION).first()
        await expect(firstResult).toContainText('Guava harvest manual')
        await expect(firstResult).toContainText(GUAVA_TOKEN)
      })

      await test.step('APP-PUBLIC-SEARCH-RESULTS-004: pressing Escape hides the results panel', async () => {
        await page.locator(SEARCH_INPUT).press('Escape')
        await expect(page.locator(RESULTS_PANEL)).toBeHidden()
      })

      await test.step('APP-PUBLIC-SEARCH-RESULTS-005: maxResults caps the visible result count', async () => {
        // Re-open the panel with a query that matches both indexed pages.
        // The maxResults cap of 5 (from the schema) keeps every match visible
        // here; we assert the count never exceeds the configured cap.
        await page.locator(SEARCH_INPUT).fill('reference')
        await expect(page.locator(RESULTS_PANEL)).toBeVisible()
        const count = await page.locator(RESULT_OPTION).count()
        expect(count).toBeLessThanOrEqual(5)
      })

      await test.step('APP-PUBLIC-SEARCH-RESULTS-003: clicking a result navigates to that page', async () => {
        await page.locator(SEARCH_INPUT).fill(GUAVA_TOKEN)
        await expect(page.locator(RESULT_OPTION).first()).toBeVisible()
        await page.locator(RESULT_OPTION).first().click()
        await expect(page).toHaveURL(/\/guava$/)
      })
    }
  )

  // REGRESSION-SPLIT: red-rollup APP-PUBLIC-SEARCH-RESULTS-006 — the empty line is not drawn in the search input's anatomy yet; folds into APP-PUBLIC-SEARCH-RESULTS-REGRESSION once its criterion is green
  test.fixme(
    'APP-PUBLIC-SEARCH-RESULTS-REGRESSION-2: a visitor who searches for a word no page holds is told so, then finds the page once the word is right',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('APP-PUBLIC-SEARCH-RESULTS-006: a query no page matches shows one muted line naming it', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/',
              components: [{ type: 'search-input', scope: 'page' }],
            },
            {
              id: 'lychee',
              name: 'lychee',
              path: '/lychee',
              components: [
                { type: 'text', element: 'h1', content: 'Lychee season notes' },
                { type: 'text', element: 'p', content: `Harvest calendar for ${LYCHEE_TOKEN}.` },
              ],
            },
          ],
        })
        await page.goto('/')
        await waitForIslandReady(page, SEARCH_ISLAND)
        await page.locator(SEARCH_INPUT).fill('zeppelin')
        const empty = page.locator(`${SEARCH_ISLAND} [data-slot="search-input-empty"]`)
        await expect(empty).toContainText('zeppelin')
        await expect(page.locator(RESULT_OPTION)).toHaveCount(0)
        await page.locator(SEARCH_INPUT).fill(LYCHEE_TOKEN)
        await expect(page.locator(RESULT_OPTION)).toHaveCount(1)
      })
    }
  )
})
