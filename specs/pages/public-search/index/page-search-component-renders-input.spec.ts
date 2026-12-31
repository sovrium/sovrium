/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Public-pages Search — page-scoped search-input renders an input
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 * User Story: US-PAGES-PUBLIC-SEARCH-001
 */

test.describe('US-PAGES-PUBLIC-SEARCH-001: page-scoped search-input component renders input', () => {
  test(
    'APP-PUBLIC-SEARCH-COMPONENT-001: schema accepts type: search-input with scope: page, placeholder and maxResults',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page configured with a page-scoped `search-input` component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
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
        ],
      })

      // WHEN: navigating to the page
      await page.goto('/')

      // THEN: the search input is rendered and visible
      await expect(page.locator('input[type="search"]')).toBeVisible()
    }
  )

  test(
    'APP-PUBLIC-SEARCH-COMPONENT-002: server-rendered HTML contains the search input markup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page-scoped `search-input` component on the home page
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'search-input', scope: 'page' }],
          },
        ],
      })

      // WHEN: fetching the SSR HTML before any client hydration
      const response = await page.request.get('/')
      const html = await response.text()

      // THEN: the search input markup is present in the server response
      expect(html).toMatch(/<input[^>]*type="search"/)
    }
  )

  test(
    'APP-PUBLIC-SEARCH-COMPONENT-003: configured placeholder text appears on the input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page-scoped `search-input` component with a custom placeholder
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [{ type: 'search-input', scope: 'page', placeholder: 'Find anything...' }],
          },
        ],
      })

      // WHEN: navigating to the page
      await page.goto('/')

      // THEN: the placeholder text matches the schema configuration
      await expect(page.locator('input[type="search"]').first()).toHaveAttribute(
        'placeholder',
        'Find anything...'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PUBLIC-SEARCH-COMPONENT-REGRESSION: page-scoped search-input schema + SSR + placeholder',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page-scoped `search-input` component with custom placeholder and maxResults
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            components: [
              {
                type: 'search-input',
                scope: 'page',
                placeholder: 'Search the site...',
                maxResults: 5,
              },
            ],
          },
        ],
      })

      await test.step('APP-PUBLIC-SEARCH-COMPONENT-002: schema validates and SSRs an input element', async () => {
        const response = await page.request.get('/')
        const html = await response.text()
        expect(html).toMatch(/<input[^>]*type="search"/)
      })

      await test.step('APP-PUBLIC-SEARCH-COMPONENT-001: navigating to the page renders an accessible search input', async () => {
        await page.goto('/')
        await expect(page.locator('input[type="search"]')).toBeVisible()
      })

      await test.step('APP-PUBLIC-SEARCH-COMPONENT-003: placeholder text from the schema appears on the input', async () => {
        await expect(page.locator('input[type="search"]').first()).toHaveAttribute(
          'placeholder',
          'Search the site...'
        )
      })
    }
  )
})
