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
 * E2E Tests for Standalone Pagination Component
 *
 */

/**
 * Page 3 of 12 named with shadcn/ui's Pagination parts: `pagination` on the
 * landmark, `pagination-content` on its list, `pagination-item` around every
 * control, `pagination-link` on Previous, Next and the five page numbers
 * (1, 2, 3, 4, 12), and `pagination-ellipsis` on the two gaps. The current page
 * states `data-active` beside `aria-current`; its neighbour states neither.
 * The controls stay buttons and the gaps still read `...`.
 */
async function expectPaginationAnatomy(page: Page): Promise<void> {
  const pager = page.getByRole('navigation', { name: 'Pagination' })
  await expect(pager).toHaveAttribute('data-slot', 'pagination')

  const content = pager.locator('ul[data-slot="pagination-content"]')
  await expect(content).toHaveCount(1)

  const controls = content.locator('li[data-slot="pagination-item"] [data-slot="pagination-link"]')
  await expect(controls).toHaveCount(7)
  await expect(content.getByRole('button', { name: 'Previous' })).toHaveAttribute(
    'data-slot',
    'pagination-link'
  )
  await expect(content.getByRole('button', { name: 'Next' })).toHaveAttribute(
    'data-slot',
    'pagination-link'
  )

  const current = content.getByRole('button', { name: '3', exact: true })
  await expect(current).toHaveAttribute('data-slot', 'pagination-link')
  await expect(current).toHaveAttribute('aria-current', 'page')
  await expect(current).toHaveAttribute('data-active', /^(true|)$/)

  const neighbour = content.getByRole('button', { name: '2', exact: true })
  await expect(neighbour).toHaveAttribute('data-slot', 'pagination-link')
  await expect(neighbour).not.toHaveAttribute('aria-current', 'page')
  await expect(neighbour).not.toHaveAttribute('data-active', /^(true|)$/)

  // Page 3 of 12 with one sibling draws 1 2 3 4 … 12: page 2 touches page 1,
  // so the only gap is the one before 12.
  const gap = content.locator('[data-slot="pagination-ellipsis"]')
  await expect(gap).toHaveCount(1)
  await expect(gap).toHaveAttribute('aria-hidden', 'true')
  await expect(gap).toHaveText('...')
}

test.describe('US-PAGES-NAVIGATION-003: Pagination Standalone Component', () => {
  const paginationSchema = {
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'articles',
        path: '/articles',
        components: [
          {
            type: 'pagination',
            props: { id: 'article-pagination' },
            totalPages: 12,
            currentPage: 3,
            siblingCount: 1,
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-PAGINATION-001: type: pagination renders page number buttons with prev/next controls',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a standalone pagination component on page 3 of 12
      await startServerWithSchema(paginationSchema)

      // WHEN: user navigates to the page
      await page.goto('/articles')

      // THEN: pagination nav is visible with prev, next, and page numbers
      const nav = page.getByRole('navigation', { name: /pagination/i })
      await expect(nav).toBeVisible()
      // Previous and Next buttons
      await expect(page.getByRole('button', { name: /previous/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
      // Current page (3) should be highlighted
      await expect(page.getByRole('button', { name: '3', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PAGINATION-002: currentPage highlights the active page number',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: pagination at page 3
      await startServerWithSchema(paginationSchema)

      // WHEN: navigating to the articles page showing page 3
      await page.goto('/articles')

      // THEN: page 3 button has active/current styling (aria-current or active class)
      const page3 = page.getByRole('button', { name: '3', exact: true })
      await expect(page3).toBeVisible()
      // Active page should have aria-current="page" or a data-active attribute
      await expect(page3).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'APP-PAGES-PAGINATION-003: siblingCount controls how many adjacent page numbers are shown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: pagination with siblingCount: 1, current page 3, total 12
      await startServerWithSchema(paginationSchema)

      // WHEN: navigating to the articles page with sibling-count-controlled pagination
      await page.goto('/articles')

      // THEN: pages 2, 3, 4 are visible (siblings of current page 3)
      await expect(page.getByRole('button', { name: '2', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '3', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '4', exact: true })).toBeVisible()
      // Page 1 and last page (12) should also be visible as boundaries
      await expect(page.getByRole('button', { name: '1', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '12', exact: true })).toBeVisible()
      // Ellipsis should appear between boundaries and siblings
      await expect(page.getByText('...')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-PAGINATION-007: names its parts as shadcn/ui does: the pager, its list, each item, each control and each gap name their part, and the current page states it is active',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: pagination on page 3 of 12 with one sibling either side
      await startServerWithSchema(paginationSchema)

      // WHEN: user navigates to the articles page
      await page.goto('/articles')

      // THEN: the parts carry shadcn/ui's names (Reference: shadcn/ui Pagination)
      await expectPaginationAnatomy(page)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-PAGINATION-REGRESSION: pagination renders with active page and navigation controls',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await startServerWithSchema(paginationSchema)
      await page.goto('/articles')

      await test.step('APP-PAGES-PAGINATION-001: renders prev/next and page numbers', async () => {
        await expect(page.getByRole('navigation', { name: /pagination/i })).toBeVisible()
        await expect(page.getByRole('button', { name: /previous/i })).toBeVisible()
        await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
      })

      await test.step('APP-PAGES-PAGINATION-002: highlights active page', async () => {
        const page3 = page.getByRole('button', { name: '3', exact: true })
        await expect(page3).toBeVisible()
      })

      await test.step('APP-PAGES-PAGINATION-003: sibling pages and ellipsis shown', async () => {
        await expect(page.getByRole('button', { name: '2', exact: true })).toBeVisible()
        await expect(page.getByRole('button', { name: '4', exact: true })).toBeVisible()
        await expect(page.getByText('...')).toBeVisible()
      })

      await test.step('APP-PAGES-PAGINATION-007: the parts carry the shadcn/ui names', async () => {
        await expectPaginationAnatomy(page)
      })

      {
        // ── Story: APP-PAGES-PAGINATION-REGRESSION-2 (-004, -005, -006)
        await test.step('APP-PAGES-PAGINATION-REGRESSION-2: an editor pages the article index simply, then with icons — APP-PAGES-PAGINATION-004: the simple pager draws no page numbers', async () => {
          await startServerWithSchema(articlePager({ paginationVariant: 'simple' }), {
            freshDatabase: true,
          })
          await page.goto('/articles')
          await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
          await expect(page.getByRole('button', { name: '3', exact: true })).toHaveCount(0)
        })

        await test.step('APP-PAGES-PAGINATION-006: the authored labels name the controls', async () => {
          await startServerWithSchema(
            articlePager({
              paginationVariant: 'simple',
              previousLabel: 'Newer articles',
              nextLabel: 'Older articles',
            })
          )
          await page.goto('/articles')
          await expect(page.getByRole('button', { name: 'Older articles' })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Newer articles' })).toBeVisible()
        })

        await test.step('APP-PAGES-PAGINATION-005: the icon pager keeps named controls', async () => {
          await startServerWithSchema(articlePager({ paginationVariant: 'icons' }))
          await page.goto('/articles')
          await expect(page.getByRole('button', { name: /next/i }).locator('svg')).toBeVisible()
        })
      }
    }
  )
})

// ── Pagination variants and labels ──
//
// `paginationVariant`, `previousLabel` and `nextLabel` on `pagination` (Reference: shadcn/ui
// Pagination). `default` is the numbered row, which criteria 001–003 hold.

/** The article index on page 3 of 12, with the variant and label keys spread in. */
const articlePager = (extra: Record<string, unknown>) => ({
  name: 'test-app',
  pages: [
    {
      id: '1',
      name: 'articles',
      path: '/articles',
      meta: { lang: 'en-US', title: 'Articles', description: 'The journal articles' },
      components: [
        {
          type: 'pagination',
          props: { id: 'article-pagination' },
          totalPages: 12,
          currentPage: 3,
          siblingCount: 1,
          ...extra,
        },
      ],
    },
  ],
})

test.describe('US-PAGES-NAVIGATION-003: pagination variants and labels', () => {
  test(
    'APP-PAGES-PAGINATION-004: paginationVariant simple draws only the previous and next controls, with no page numbers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The article index paged simply
      await startServerWithSchema(articlePager({ paginationVariant: 'simple' }))

      // WHEN: The page is rendered
      await page.goto('/articles')
      const nav = page.getByRole('navigation', { name: /pagination/i })

      // THEN: Previous and next are there …
      await expect(nav.getByRole('button', { name: /previous/i })).toBeVisible()
      await expect(nav.getByRole('button', { name: /next/i })).toBeVisible()

      // … and no page number is drawn, the current one included
      for (const number of ['1', '2', '3', '4', '12']) {
        await expect(nav.getByRole('button', { name: number, exact: true })).toHaveCount(0)
      }
    }
  )

  test(
    'APP-PAGES-PAGINATION-005: paginationVariant icons draws previous and next as icon-only controls that keep their accessible names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The article index with icon controls
      await startServerWithSchema(articlePager({ paginationVariant: 'icons' }))

      // WHEN: The page is rendered
      await page.goto('/articles')
      const nav = page.getByRole('navigation', { name: /pagination/i })

      // THEN: Each control draws an icon and no visible word, yet is named …
      // "No visible word" is read as a square control: a screen-reader-only
      // name is still in innerText, so the text cannot tell the two apart
      for (const name of [/previous/i, /next/i]) {
        const control = nav.getByRole('button', { name })
        await expect(control.locator('svg')).toBeVisible()
        const box = await control.boundingBox()
        expect(box).not.toBeNull()
        if (!box) return
        expect(box.width).toBeLessThanOrEqual(box.height + 1)
      }

      // … and the page numbers are still drawn around the current one
      await expect(nav.getByRole('button', { name: '3', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'APP-PAGES-PAGINATION-006: previousLabel and nextLabel name the two controls in the words the author chose',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: An article index whose controls say which way the reader travels
      await startServerWithSchema(
        articlePager({ previousLabel: 'Newer articles', nextLabel: 'Older articles' })
      )

      // WHEN: The page is rendered
      await page.goto('/articles')
      const nav = page.getByRole('navigation', { name: /pagination/i })

      // THEN: The controls carry the authored words
      await expect(nav.getByRole('button', { name: 'Newer articles' })).toBeVisible()
      await expect(nav.getByRole('button', { name: 'Older articles' })).toBeVisible()

      // AND: The default words are gone
      await expect(nav.getByRole('button', { name: /^previous$/i })).toHaveCount(0)
      await expect(nav.getByRole('button', { name: /^next$/i })).toHaveCount(0)
    }
  )
})
