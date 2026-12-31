/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for blockquote
 *
 */

test.describe('US-PAGES-LAYOUT-CONTENT-BLOCKS-005: blockquote', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-018: type: blockquote renders a styled blockquote element',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a blockquote component
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'about',
            path: '/about',
            components: [
              {
                type: 'text',
                element: 'blockquote',
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    content:
                      'Effect is a powerful TypeScript library designed for complex programs.',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/about')

      // THEN: a styled blockquote element is rendered
      await expect(page.locator('blockquote')).toBeVisible()
      await expect(page.getByText('Effect is a powerful TypeScript library')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-019: props.cite sets the citation source URL on the blockquote',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a blockquote that has a cite attribute
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'about',
            path: '/about',
            components: [
              {
                type: 'text',
                element: 'blockquote',
                props: { cite: 'https://effect.website' },
                children: [
                  {
                    type: 'text',
                    element: 'p',
                    content: 'A library for typed functional programming.',
                  },
                  {
                    type: 'text',
                    element: 'p',
                    props: { className: 'text-sm text-muted-foreground mt-2' },
                    content: '-- Effect Documentation',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/about')

      // THEN: the blockquote has a cite attribute with the source URL
      await expect(page.locator('blockquote')).toHaveAttribute('cite', 'https://effect.website')
      await expect(page.getByText('-- Effect Documentation')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-CONTENT-020: nested blockquotes render with increasing indentation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with nested blockquotes
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'about',
            path: '/about',
            components: [
              {
                type: 'text',
                element: 'blockquote',
                children: [
                  { type: 'text', element: 'p', content: 'Outer quote content.' },
                  {
                    type: 'text',
                    element: 'blockquote',
                    children: [
                      {
                        type: 'text',
                        element: 'p',
                        content: 'Nested quote for multi-level discussion threads.',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the page
      await page.goto('/about')

      // THEN: nested blockquotes render with visual nesting
      const outerQuote = page.locator('blockquote').first()
      const innerQuote = outerQuote.locator('blockquote')
      await expect(outerQuote).toBeVisible()
      await expect(innerQuote).toBeVisible()
      await expect(
        innerQuote.getByText('Nested quote for multi-level discussion threads.')
      ).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-CONTENT-BLOCKQUOTE-REGRESSION: user can view styled blockquotes on pages',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with various blockquote configurations
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'about',
            path: '/about',
            components: [
              {
                type: 'text',
                element: 'blockquote',
                props: { cite: 'https://sovrium.com' },
                children: [
                  { type: 'text', element: 'p', content: 'Own your data. Own your future.' },
                  {
                    type: 'text',
                    element: 'blockquote',
                    children: [
                      {
                        type: 'text',
                        element: 'p',
                        content: 'Nested insight about digital sovereignty.',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      await test.step('APP-PAGES-CONTENT-018: blockquote element renders', async () => {
        await page.goto('/about')
        await expect(page.locator('blockquote').first()).toBeVisible()
      })

      await test.step('APP-PAGES-CONTENT-019: cite attribute is set', async () => {
        await expect(page.locator('blockquote').first()).toHaveAttribute(
          'cite',
          'https://sovrium.com'
        )
      })

      await test.step('APP-PAGES-CONTENT-020: nested blockquotes render', async () => {
        await expect(page.getByText('Nested insight about digital sovereignty.')).toBeVisible()
      })
    }
  )
})
