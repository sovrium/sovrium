/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a gallery led by a larger first card: `featured: first`.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-gallery/featured-card.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-GALLERY-FEATURED-CARD
 */

const CARD = '[data-role="gallery-card"]'

const essaysApp = {
  name: 'gallery-featured-card',
  tables: [
    {
      name: 'essays',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'cover', type: 'url' as const },
        { name: 'published', type: 'date' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'blog',
      path: '/blog',
      meta: { lang: 'en-US', title: 'Essays', description: 'Every essay, newest first' },
      components: [
        {
          type: 'gallery' as const,
          dataSource: {
            table: 'essays',
            sort: [{ field: 'published', direction: 'desc' as const }],
          },
          layout: 'grid' as const,
          gridColumns: { mobile: 1, md: 3 },
          featured: 'first' as const,
          galleryCard: {
            coverImage: '$record.cover',
            children: [{ type: 'text' as const, element: 'h2' as const, content: '$record.title' }],
          },
        },
      ],
    },
  ],
} as const

const SEED = [
  "INSERT INTO essays (title, cover, published) VALUES ('Why we self-host', '/covers/self-host.avif', '2026-09-30')",
  "INSERT INTO essays (title, cover, published) VALUES ('Config is a contract', '/covers/contract.avif', '2026-09-12')",
  "INSERT INTO essays (title, cover, published) VALUES ('The cost of a SaaS exit', '/covers/exit.avif', '2026-08-28')",
  "INSERT INTO essays (title, cover, published) VALUES ('Reading a schema diff', '/covers/diff.avif', '2026-08-02')",
]

const cardBox = async (page: Page, title: string) => {
  const box = await page.locator(CARD, { hasText: title }).boundingBox()
  expect(box, `the "${title}" card is laid out`).not.toBeNull()
  return box!
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GALLERY-FEATURED-CARD: a featured first card', () => {
  test(
    'APP-GALLERY-FEATURED-001: from md up the first card spans two columns and sets its cover beside its title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a three-column essay grid led by a featured card, four essays published
      await startServerWithSchema(essaysApp)
      await executeQuery(SEED)

      // WHEN: the index is read on a 1280px-wide screen
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/blog')
      await expect(page.locator(CARD)).toHaveCount(4)

      // THEN: the newest essay's card is about twice as wide as the next one
      const featured = await cardBox(page, 'Why we self-host')
      const next = await cardBox(page, 'Config is a contract')
      expect(featured.width).toBeGreaterThan(next.width * 1.8)

      // AND: its cover sits beside its title, not above it
      const card = page.locator(CARD, { hasText: 'Why we self-host' })
      const cover = await card.locator('img').boundingBox()
      const title = await card.getByRole('heading', { name: 'Why we self-host' }).boundingBox()
      expect(title?.x ?? 0).toBeGreaterThanOrEqual((cover?.x ?? 0) + (cover?.width ?? 0) - 1)
    }
  )

  test(
    'APP-GALLERY-FEATURED-002: below md the featured card is an ordinary card, as wide as the others, cover above title',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same featured essay grid
      await startServerWithSchema(essaysApp)
      await executeQuery(SEED)

      // WHEN: the index is read on a 390px-wide phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/blog')
      await expect(page.locator(CARD)).toHaveCount(4)

      // THEN: the first card is as wide as the second
      const featured = await cardBox(page, 'Why we self-host')
      const next = await cardBox(page, 'Config is a contract')
      expect(Math.abs(featured.width - next.width)).toBeLessThanOrEqual(1)

      // AND: its title sits below its cover
      const card = page.locator(CARD, { hasText: 'Why we self-host' })
      const cover = await card.locator('img').boundingBox()
      const title = await card.getByRole('heading', { name: 'Why we self-host' }).boundingBox()
      expect(title?.y ?? 0).toBeGreaterThanOrEqual((cover?.y ?? 0) + (cover?.height ?? 0) - 1)
    }
  )

  test(
    'APP-GALLERY-FEATURED-003: from md up the featured card gives its cover the larger share, about 1.25 to 1 against its text, and centres the text beside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the featured essay grid
      await startServerWithSchema(essaysApp)
      await executeQuery(SEED)

      // WHEN: the index is read on a 1280px-wide screen
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/blog')
      const card = page.locator(CARD, { hasText: 'Why we self-host' })
      await expect(card).toBeVisible()

      // THEN: the cover is about 1.25 times as wide as the text column beside it
      const cover = await card.locator('img').boundingBox()
      const text = await card.locator(':has(> h2)').boundingBox()
      expect(cover, 'the cover is laid out').not.toBeNull()
      expect(text, 'the text column is laid out').not.toBeNull()
      const ratio = (cover?.width ?? 0) / (text?.width ?? 1)
      expect(ratio).toBeGreaterThan(1.15)
      expect(ratio).toBeLessThan(1.35)

      // AND: the text column is centred on the cover's height
      const coverMiddle = (cover?.y ?? 0) + (cover?.height ?? 0) / 2
      const textMiddle = (text?.y ?? 0) + (text?.height ?? 0) / 2
      expect(Math.abs(coverMiddle - textMiddle)).toBeLessThanOrEqual(2)
    }
  )

  test(
    'APP-GALLERY-FEATURED-REGRESSION: an essay index leads with a wide featured card on desktop and an ordinary one on a phone',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-GALLERY-FEATURED-001: from md up the first card spans two columns and sets its cover beside its title', async () => {
        // GIVEN: a three-column essay grid led by a featured card, four essays published
        await startServerWithSchema(essaysApp)
        await executeQuery(SEED)

        // WHEN: the index is read on a 1280px-wide screen
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/blog')
        await expect(page.locator(CARD)).toHaveCount(4)

        // THEN: the newest essay's card is about twice as wide as the next one
        const featured = await cardBox(page, 'Why we self-host')
        const next = await cardBox(page, 'Config is a contract')
        expect(featured.width).toBeGreaterThan(next.width * 1.8)

        // AND: its cover sits beside its title, not above it
        const card = page.locator(CARD, { hasText: 'Why we self-host' })
        const cover = await card.locator('img').boundingBox()
        const title = await card.getByRole('heading', { name: 'Why we self-host' }).boundingBox()
        expect(title?.x ?? 0).toBeGreaterThanOrEqual((cover?.x ?? 0) + (cover?.width ?? 0) - 1)
      })

      await test.step('APP-GALLERY-FEATURED-002: below md the featured card is an ordinary card, as wide as the others, cover above title', async () => {
        // GIVEN: the same featured essay grid
        await startServerWithSchema(essaysApp, { reuseIfSame: true })
        // SEED is already in the database the first step seeded.

        // WHEN: the index is read on a 390px-wide phone
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/blog')
        await expect(page.locator(CARD)).toHaveCount(4)

        // THEN: the first card is as wide as the second
        const featured = await cardBox(page, 'Why we self-host')
        const next = await cardBox(page, 'Config is a contract')
        expect(Math.abs(featured.width - next.width)).toBeLessThanOrEqual(1)

        // AND: its title sits below its cover
        const card = page.locator(CARD, { hasText: 'Why we self-host' })
        const cover = await card.locator('img').boundingBox()
        const title = await card.getByRole('heading', { name: 'Why we self-host' }).boundingBox()
        expect(title?.y ?? 0).toBeGreaterThanOrEqual((cover?.y ?? 0) + (cover?.height ?? 0) - 1)
      })

      await test.step('APP-GALLERY-FEATURED-003: from md up the featured card gives its cover the larger share, about 1.25 to 1 against its text, and centres the text beside it', async () => {
        // GIVEN: the featured essay grid
        await startServerWithSchema(essaysApp, { reuseIfSame: true })
        // SEED is already in the database the first step seeded.

        // WHEN: the index is read on a 1280px-wide screen
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/blog')
        const card = page.locator(CARD, { hasText: 'Why we self-host' })
        await expect(card).toBeVisible()

        // THEN: the cover is about 1.25 times as wide as the text column beside it
        const cover = await card.locator('img').boundingBox()
        const text = await card.locator(':has(> h2)').boundingBox()
        expect(cover, 'the cover is laid out').not.toBeNull()
        expect(text, 'the text column is laid out').not.toBeNull()
        const ratio = (cover?.width ?? 0) / (text?.width ?? 1)
        expect(ratio).toBeGreaterThan(1.15)
        expect(ratio).toBeLessThan(1.35)

        // AND: the text column is centred on the cover's height
        const coverMiddle = (cover?.y ?? 0) + (cover?.height ?? 0) / 2
        const textMiddle = (text?.y ?? 0) + (text?.height ?? 0) / 2
        expect(Math.abs(coverMiddle - textMiddle)).toBeLessThanOrEqual(2)
      })
    }
  )
})
