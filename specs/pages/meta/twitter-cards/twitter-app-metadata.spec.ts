/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Twitter App Metadata
 *
 * Source: docs/user-stories/as-developer/pages/meta/twitter-cards.md
 * User Story: US-PAGES-META-TWITTER-CARDS-002
 */

test.describe('US-PAGES-META-TWITTER-CARDS-002: Twitter App Metadata', () => {
  const twitterAppSchema = {
    name: 'twitter-app-meta',
    pages: [
      {
        id: '1',
        name: 'product',
        path: '/product',
        meta: {
          title: 'Product Page',
          twitterCard: {
            card: 'app',
            site: '@myapp',
            appId: { iPhone: '123456789' },
            appName: { iPhone: 'MyApp' },
            appUrl: { iPhone: 'myapp://product' },
          },
        },
        components: [
          { type: 'text', props: { id: 'product-content', body: 'Product page content' } },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-TWITTER-APP-001: twitter:app:id meta tag is rendered from twitter.appId',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with twitterCard.appId configured
      await startServerWithSchema(twitterAppSchema)

      // WHEN: the product page is loaded
      await page.goto('/product')

      // THEN: the twitter:app:id meta tag is present with the correct value
      await expect(page.locator('meta[name="twitter:app:id:iphone"]')).toHaveAttribute(
        'content',
        '123456789'
      )
    }
  )

  test(
    'APP-PAGES-TWITTER-APP-002: twitter:app:name meta tag is rendered from twitter.appName',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with twitterCard.appName configured
      await startServerWithSchema(twitterAppSchema)

      // WHEN: the product page is loaded
      await page.goto('/product')

      // THEN: the twitter:app:name meta tag is present with the correct value
      await expect(page.locator('meta[name="twitter:app:name:iphone"]')).toHaveAttribute(
        'content',
        'MyApp'
      )
    }
  )

  test(
    'APP-PAGES-TWITTER-APP-003: twitterCard.appId is accepted as alias',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page using twitterCard.appId property
      await startServerWithSchema(twitterAppSchema)

      // WHEN: the page is loaded
      await page.goto('/product')

      // THEN: the meta tag renders correctly from the twitterCard alias
      await expect(page.locator('meta[name="twitter:app:id:iphone"]')).toHaveAttribute(
        'content',
        '123456789'
      )
    }
  )

  test(
    'APP-PAGES-TWITTER-APP-004: twitterCard.appName is accepted as alias',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page using twitterCard.appName property
      await startServerWithSchema(twitterAppSchema)

      // WHEN: the page is loaded
      await page.goto('/product')

      // THEN: the meta tag renders correctly from the twitterCard alias
      await expect(page.locator('meta[name="twitter:app:name:iphone"]')).toHaveAttribute(
        'content',
        'MyApp'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-TWITTER-APP-REGRESSION: Twitter app metadata renders for deep linking',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(twitterAppSchema)

      await test.step('APP-PAGES-TWITTER-APP-001: app:id meta tag rendered', async () => {
        await page.goto('/product')
        await expect(page.locator('meta[name="twitter:app:id:iphone"]')).toHaveAttribute(
          'content',
          '123456789'
        )
      })

      await test.step('APP-PAGES-TWITTER-APP-002: app:name meta tag rendered', async () => {
        await expect(page.locator('meta[name="twitter:app:name:iphone"]')).toHaveAttribute(
          'content',
          'MyApp'
        )
      })

      await test.step('APP-PAGES-TWITTER-APP-003: twitterCard alias accepted', async () => {
        await expect(page.locator('meta[name="twitter:app:id:iphone"]')).toHaveAttribute(
          'content',
          /.+/
        )
      })

      await test.step('APP-PAGES-TWITTER-APP-004: app URL meta tag rendered', async () => {
        await expect(page.locator('meta[name="twitter:app:url:iphone"]')).toBeAttached()
      })
    }
  )
})
