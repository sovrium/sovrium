/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { commitFilterRow, pickFilterField } from '@/specs/helpers/filter-bar-rows'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for loading a table grid page by page under one scroll —
 * `pagination.style: 'loadMore'` on the grid.
 *
 * Source: src/domain/models/app/pages/components/pagination.ts
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOAD-MORE
 *
 * A long list has no "show all": the records API serves at most 100 rows at a time
 * (`API-TABLES-RECORDS-LIST-050`), and a grid that raised the ceiling for itself would let one page
 * load the whole table on every visit. `loadMore` lets the reader scroll one list rather than click
 * through its pages, one bounded request at a time, with every row reachable.
 *
 * `dataSource.pagination.style: loadMore` serves galleries and lists; the grid reads its own
 * component-level `pagination` block, so the style is declared there. The grid draws the same "Load
 * more" control for cursor-paginated system feeds; these specs describe it over an offset-paginated
 * table.
 *
 * The filter and the search box are page components above the grid, publishing
 * on the `photos` channel the grid subscribes to.
 *
 * Rows are read as `tbody tr[data-row-id]` in document order; an unsorted list
 * is served in id order (`API-TABLES-RECORDS-LIST-053`), so PHOTO-0001 is always
 * the first row and PHOTO-NNNN the NNNNth.
 */

const loadMoreApp = (pageSize: number) =>
  ({
    name: 'load-more-grid-app',
    tables: [
      {
        name: 'photos',
        permissions: { read: 'all' },
        fields: [
          { name: 'reference', type: 'single-line-text', required: true },
          { name: 'score', type: 'integer' },
        ],
      },
    ],
    pages: [
      {
        name: 'photos',
        path: '/photos',
        meta: { lang: 'en-US', title: 'Photos', description: 'Photo contest' },
        components: [
          {
            type: 'filter-bar' as const,
            publishes: { bindTo: 'photos' },
            fieldsFrom: { table: 'photos' },
          },
          {
            type: 'table' as const,
            dataSource: { table: 'photos', bindTo: 'photos', sharedFilter: {} },
            pagination: { pageSize, style: 'loadMore' as const },
            columns: [
              { field: 'reference', label: 'Reference' },
              { field: 'score', label: 'Score' },
            ],
          },
        ],
      },
    ],
  }) as const

/**
 * `count` photos PHOTO-0001..PHOTO-NNNN, whose score FALLS as the
 * reference rises — so sorting by score ascending puts the LAST reference
 * first, which no page-1-of-the-unsorted-list can impersonate.
 */
const seedPhotos = (count: number): string =>
  `INSERT INTO photos (reference, score)
     SELECT 'PHOTO-' || lpad(g::text, 4, '0'), ${count + 1} - g FROM generate_series(1, ${count}) AS g`

const dataRows = (page: Page) => page.locator('tbody tr[data-row-id]')
const loadMore = (page: Page) => page.getByRole('button', { name: /load more/i })

/**
 * Add `reference contains <value>` in the filter bar composed above the grid,
 * which publishes the condition on the channel the grid listens to.
 */
const filterReferencesContaining = async (page: Page, value: string): Promise<void> => {
  await waitForIslandReady(page, '[data-island="filter-bar"]')
  await pickFilterField(page, 'reference')
  await page.locator('[data-filter-operator-select]').last().selectOption('contains')
  await page.locator('[data-filter-value-input]').last().fill(value)
  await commitFilterRow(page)
}

const gridReady = async (page: Page, firstPage: number): Promise<void> => {
  await page.goto('/photos')
  await expect(dataRows(page)).toHaveCount(firstPage)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOAD-MORE: Load more', () => {
  test(
    'APP-PAGES-DATATABLE-LOADMORE-001: the load-more button appends the next page under the rows already shown',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 60 photos and a grid loading 25 at a time
      await startServerWithSchema(loadMoreApp(25))
      await executeQuery(seedPhotos(60))

      // WHEN: the grid renders
      await gridReady(page, 25)

      // THEN: the first 25 are on screen
      await expect(dataRows(page).first()).toContainText('PHOTO-0001')
      await expect(dataRows(page).last()).toContainText('PHOTO-0025')

      // WHEN: the reader asks for more
      await loadMore(page).click()

      // THEN: the next 25 are APPENDED — rows 1–50 on one screen, not 26–50
      // in place of the first page
      await expect(dataRows(page)).toHaveCount(50)
      await expect(dataRows(page).first()).toContainText('PHOTO-0001')
      await expect(dataRows(page).nth(25)).toContainText('PHOTO-0026')
      await expect(dataRows(page).last()).toContainText('PHOTO-0050')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-002: changing the sort or the filter starts again from the first page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two pages already loaded
      await startServerWithSchema(loadMoreApp(25))
      await executeQuery(seedPhotos(60))
      await gridReady(page, 25)
      await loadMore(page).click()
      await expect(dataRows(page)).toHaveCount(50)

      // WHEN: the reader sorts by score, lowest first
      await page.getByRole('columnheader', { name: 'Score' }).click()

      // THEN: the list restarts at one page of the NEW order — the lowest
      // score belongs to PHOTO-0060, which was not on screen before
      await expect(dataRows(page)).toHaveCount(25)
      await expect(dataRows(page).first()).toContainText('PHOTO-0060')

      // WHEN: the reader then filters the references containing "-001"
      await filterReferencesContaining(page, '-001')

      // THEN: the ten matches (PHOTO-0010..PHOTO-0019) are shown from the start,
      // not an empty window 25 rows into them
      await expect(dataRows(page)).toHaveCount(10)
      await expect(dataRows(page).filter({ hasText: 'PHOTO-0015' })).toHaveCount(1)
      await expect(loadMore(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-003: a load-more grid draws no page-size selector and no page controls',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a load-more grid, whose numbered sibling would offer page sizes
      await startServerWithSchema(loadMoreApp(25))
      await executeQuery(seedPhotos(60))

      // WHEN: the grid renders
      await gridReady(page, 25)

      // THEN: the one control is the load-more button
      await expect(loadMore(page)).toBeVisible()

      // AND: nothing asks the reader to pick a page size or a page number —
      // the size is the author's, and the pages are one list
      await expect(page.locator('select[data-page-size]')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Previous page' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Next page' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-004: the load-more button disappears once every row is on screen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 60 photos, 25 at a time — the last page is short
      await startServerWithSchema(loadMoreApp(25))
      await executeQuery(seedPhotos(60))
      await gridReady(page, 25)

      // WHEN: the reader loads twice
      await loadMore(page).click()
      await expect(dataRows(page)).toHaveCount(50)
      await loadMore(page).click()

      // THEN: all 60 are on screen, the last one included
      await expect(dataRows(page)).toHaveCount(60)
      await expect(dataRows(page).last()).toContainText('PHOTO-0060')

      // AND: there is nothing left to ask for, so there is no button — not a
      // disabled one, which reads as a permission problem
      await expect(loadMore(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-005: every one of 1,250 rows is reachable by loading again, one bounded request at a time',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)

      // GIVEN: a contest list of 1,250 photos, 100 rows at a time
      await startServerWithSchema(loadMoreApp(100))
      await executeQuery(seedPhotos(1250))
      const limits: number[] = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        if (url.pathname.includes('/records') && url.searchParams.has('limit')) {
          limits.push(Number(url.searchParams.get('limit')))
        }
      })
      await gridReady(page, 100)

      // WHEN: the reader loads until nothing is left
      for (let loaded = 100; loaded < 1250; loaded = Math.min(loaded + 100, 1250)) {
        await loadMore(page).click()
        await expect(dataRows(page)).toHaveCount(Math.min(loaded + 100, 1250))
      }

      // THEN: the very last photo is on screen and the button is gone
      await expect(dataRows(page).last()).toContainText('PHOTO-1250')
      await expect(loadMore(page)).toHaveCount(0)

      // AND: no request asked for more than the API serves — thirteen windows,
      // not one "show all"
      expect(limits.length).toBeGreaterThanOrEqual(13)
      expect(Math.max(...limits)).toBeLessThanOrEqual(100)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-REGRESSION: an organiser scrolls the whole contest list in one view, re-sorts it, and reaches the last row',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)
      await startServerWithSchema(loadMoreApp(100))
      await executeQuery(seedPhotos(1250))
      await gridReady(page, 100)

      await test.step('APP-PAGES-DATATABLE-LOADMORE-003: a load-more grid draws no page-size selector and no page controls', async () => {
        await expect(loadMore(page)).toBeVisible()
        await expect(page.locator('select[data-page-size]')).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Previous page' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-LOADMORE-001: the load-more button appends the next page under the rows already shown', async () => {
        await loadMore(page).click()
        await expect(dataRows(page)).toHaveCount(200)
        await expect(dataRows(page).first()).toContainText('PHOTO-0001')
        await expect(dataRows(page).last()).toContainText('PHOTO-0200')
      })

      await test.step('APP-PAGES-DATATABLE-LOADMORE-002: changing the sort or the filter starts again from the first page', async () => {
        await page.getByRole('columnheader', { name: 'Score' }).click()
        await expect(dataRows(page)).toHaveCount(100)
        await expect(dataRows(page).first()).toContainText('PHOTO-1250')
        await page.getByRole('columnheader', { name: 'Reference' }).click()
        await expect(dataRows(page)).toHaveCount(100)
        await expect(dataRows(page).first()).toContainText('PHOTO-0001')
      })

      await test.step('APP-PAGES-DATATABLE-LOADMORE-005: every one of 1,250 rows is reachable by loading again, one bounded request at a time', async () => {
        for (let loaded = 100; loaded < 1250; loaded = Math.min(loaded + 100, 1250)) {
          await loadMore(page).click()
          await expect(dataRows(page)).toHaveCount(Math.min(loaded + 100, 1250))
        }
        await expect(dataRows(page).last()).toContainText('PHOTO-1250')
      })

      await test.step('APP-PAGES-DATATABLE-LOADMORE-004: the load-more button disappears once every row is on screen', async () => {
        await expect(loadMore(page)).toHaveCount(0)
      })

      // ── Story 2: the same list paged by scroll
      {
        await test.step('APP-PAGES-DATATABLE-LOADMORE-INFINITE-REGRESSION: an organiser scrolls the contest list to its end, by mouse and by keyboard, and re-sorts it', async () => {
          await startServerWithSchema(infiniteApp(25), { freshDatabase: true })
          await executeQuery(seedPhotos(60))
          await gridReady(page, 25)
        })

        await test.step('APP-PAGES-DATATABLE-LOADMORE-012: the summary totals every row of the view', async () => {
          expect(await summaryValue(page, 'Total score')).toBe('1830')
        })

        await test.step('APP-PAGES-DATATABLE-LOADMORE-010: a row added meanwhile is neither repeated nor slipped in', async () => {
          await executeQuery(
            "INSERT INTO photos (id, reference, score) VALUES (0, 'PHOTO-0000', 61)"
          )
        })

        await test.step('APP-PAGES-DATATABLE-LOADMORE-006: scrolling loads the next page', async () => {
          await scrollToLastRow(page)
          await expect(dataRows(page)).toHaveCount(50)
          const references = await loadedReferences(page)
          expect(references[25]).toBe('PHOTO-0026')
          expect(new Set(references).size).toBe(50)
        })

        await test.step('APP-PAGES-DATATABLE-LOADMORE-007: the loaded count is announced', async () => {
          await expect(page.getByRole('status')).toContainText('50 of 61 loaded')
        })

        await test.step('APP-PAGES-DATATABLE-LOADMORE-008: the keyboard fallback loads the rest', async () => {
          await loadMore(page).focus()
          await page.keyboard.press('Enter')
          // The continuation carries on past the last row loaded, so the row
          // added before the window is not appended: 60 rows, ending at PHOTO-0060
          await expect(dataRows(page)).toHaveCount(60)
          await expect(dataRows(page).last()).toContainText('PHOTO-0060')
          await expect(loadMore(page)).toHaveCount(0)
        })

        await test.step('APP-PAGES-DATATABLE-LOADMORE-009: a re-sort starts from the first page', async () => {
          await page.getByRole('columnheader', { name: 'Score' }).click()
          await expect(dataRows(page)).toHaveCount(25)
          await expect(dataRows(page).first()).toContainText('PHOTO-0060')
        })

        await test.step('APP-PAGES-DATATABLE-LOADMORE-011: a search starts again from the first page', async () => {
          await page.getByRole('searchbox', { name: 'Search photos' }).fill('PHOTO-004')
          await expect(dataRows(page)).toHaveCount(10)
        })
      }
    }
  )
})

// ── Infinite scroll ─────────────────────────────────────────────────────────
//
// `pagination.style: infinite` on the grid (an infinite query, in TanStack's
// term): a sentinel at the end of the rows loads the next page through the same
// offset continuation `loadMore` uses, with a focusable "Load more" fallback for
// the keyboard. The next page is asked for only once the reader has scrolled, so
// 60 rows of 25 always overflow the viewport and the scroll below is real. Rows
// are read as above; the count announced is read from the grid's polite live
// region.

/** The contest grid, paging by scroll. */
const infiniteApp = (pageSize: number) => ({
  name: 'infinite-grid-app',
  tables: [
    {
      name: 'photos',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'reference', type: 'single-line-text' as const, required: true },
        { name: 'score', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      name: 'photos',
      path: '/photos',
      meta: { lang: 'en-US', title: 'Photos', description: 'Photo contest' },
      components: [
        {
          type: 'search-input',
          placeholder: 'Search photos',
          publishes: { bindTo: 'photos', param: 'q' },
        },
        {
          type: 'filter-bar',
          publishes: { bindTo: 'photos' },
          fieldsFrom: { table: 'photos' },
        },
        {
          type: 'table',
          dataSource: { table: 'photos', bindTo: 'photos', sharedFilter: {} },
          pagination: { pageSize, style: 'infinite' },
          summary: [{ field: 'score', function: 'sum', label: 'Total score' }],
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'score', label: 'Score' },
          ],
        } as unknown,
      ],
    },
  ],
})

/** Scroll the last loaded row into view, which brings the sentinel after it on screen. */
const scrollToLastRow = (page: Page) => dataRows(page).last().scrollIntoViewIfNeeded()

/** The references on screen, in document order. */
const loadedReferences = async (page: Page): Promise<string[]> =>
  dataRows(page).evaluateAll((rows) =>
    rows.map((row) => /PHOTO-\d{4}/.exec(row.textContent ?? '')?.[0] ?? '')
  )

/**
 * The value a named footer summary displays — the trailing token of its
 * `{label}: {value}` cell, so a failure reads as the number itself.
 */
const summaryValue = async (page: Page, label: string): Promise<string> => {
  const cell = page.locator('[data-summary] td').filter({ hasText: label })
  await expect(cell).toHaveCount(1)
  const text = (await cell.innerText()).trim()
  const match = /:\s*(.+)$/.exec(text)
  if (!match?.[1]) throw new Error(`Summary "${label}" rendered no value: "${text}"`)
  return match[1].trim()
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOAD-MORE: infinite scroll', () => {
  test(
    'APP-PAGES-DATATABLE-LOADMORE-006: style infinite loads the next page when the reader scrolls to the end of the rows, until every row is on screen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 60 photos and a grid loading 25 at a time by scroll
      await startServerWithSchema(infiniteApp(25))
      await executeQuery(seedPhotos(60))

      // WHEN: The grid renders
      await gridReady(page, 25)

      // THEN: It draws no page controls and no page-size selector
      await expect(page.getByRole('button', { name: 'Previous page' })).toHaveCount(0)
      await expect(page.locator('select[data-page-size]')).toHaveCount(0)

      // WHEN: The reader scrolls to the last row, twice
      await scrollToLastRow(page)
      await expect(dataRows(page)).toHaveCount(50)
      await scrollToLastRow(page)

      // THEN: All 60 rows are on screen, in order, and no further page is asked for
      await expect(dataRows(page)).toHaveCount(60)
      await expect(dataRows(page).first()).toContainText('PHOTO-0001')
      await expect(dataRows(page).last()).toContainText('PHOTO-0060')
      await expect(loadMore(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-007: while a page loads the table body is busy, and a polite live region announces how many rows are loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The grid on its first 25 rows of 60
      await startServerWithSchema(infiniteApp(25))
      await executeQuery(seedPhotos(60))
      await gridReady(page, 25)
      const body = page.locator('tbody').first()
      const status = page.getByRole('status')

      // WHEN: Every later read of the rows — the second page — is held while
      // the reader scrolls to the end
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route(/\/api\/tables\/photos\/records/, async (route) => {
        await gate
        await route.continue()
      })
      await scrollToLastRow(page)

      // THEN: The body says it is busy while the page is on its way
      await expect(body).toHaveAttribute('aria-busy', 'true')

      // WHEN: The page arrives
      release()

      // THEN: The body is at rest and the count is announced
      await expect(dataRows(page)).toHaveCount(50)
      await expect(body).not.toHaveAttribute('aria-busy', 'true')
      await expect(status).toHaveAttribute('aria-live', 'polite')
      await expect(status).toContainText('50 of 60 loaded')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-008: a keyboard reader reaches a Load more control at the end of the rows that loads the next page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The infinite grid on its first 25 rows
      await startServerWithSchema(infiniteApp(25))
      await executeQuery(seedPhotos(60))
      await gridReady(page, 25)

      // WHEN: The reader moves focus to the fallback control and presses it
      await loadMore(page).focus()
      await expect(loadMore(page)).toBeFocused()
      await page.keyboard.press('Enter')

      // THEN: The next page is appended under the first
      await expect(dataRows(page)).toHaveCount(50)
      await expect(dataRows(page).nth(25)).toContainText('PHOTO-0026')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-009: changing the sort of an infinite grid reloads it from the first page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Two pages of the infinite grid already loaded
      await startServerWithSchema(infiniteApp(25))
      await executeQuery(seedPhotos(60))
      await gridReady(page, 25)
      await scrollToLastRow(page)
      await expect(dataRows(page)).toHaveCount(50)

      // WHEN: The reader sorts by score, lowest first
      await page.getByRole('columnheader', { name: 'Score' }).click()

      // THEN: The grid starts again from one page, led by the lowest score —
      // the last reference
      await expect(dataRows(page)).toHaveCount(25)
      await expect(dataRows(page).first()).toContainText('PHOTO-0060')

      // AND: Scrolling on loads the next page of the NEW order
      await scrollToLastRow(page)
      await expect(dataRows(page)).toHaveCount(50)
      await expect(dataRows(page).nth(25)).toContainText('PHOTO-0035')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-010: a row added while pages are loaded is left out of the continuation, no loaded row repeats, and the count announced includes it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The infinite grid on its first 25 of 60 rows, in id order
      await startServerWithSchema(infiniteApp(25))
      await executeQuery(seedPhotos(60))
      await gridReady(page, 25)

      // WHEN: Another desk records a photo whose id sorts BEFORE every
      // loaded row — an offset continuation would now hand back PHOTO-0025 a
      // second time as the first row of page two
      await executeQuery("INSERT INTO photos (id, reference, score) VALUES (0, 'PHOTO-0000', 61)")

      // AND: The reader scrolls on
      await scrollToLastRow(page)

      // THEN: The next page carries on from the last row loaded — PHOTO-0026,
      // not PHOTO-0025 again — and the new row is not slipped into the window
      await expect(dataRows(page)).toHaveCount(50)
      const references = await loadedReferences(page)
      expect(references[25]).toBe('PHOTO-0026')
      expect(references.at(-1)).toBe('PHOTO-0050')
      expect(new Set(references).size).toBe(references.length)
      expect(references).not.toContain('PHOTO-0000')

      // AND: The count announced is out of the new total
      await expect(page.getByRole('status')).toContainText('50 of 61 loaded')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-011: changing the filter or the search of an infinite grid reloads it from the first page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Two pages of the infinite grid already loaded
      await startServerWithSchema(infiniteApp(25))
      await executeQuery(seedPhotos(60))
      await gridReady(page, 25)
      await scrollToLastRow(page)
      await expect(dataRows(page)).toHaveCount(50)

      // WHEN: The reader searches for the references in the forties
      await page.getByRole('searchbox', { name: 'Search photos' }).fill('PHOTO-004')

      // THEN: The grid starts again on the ten matches, from the first
      await expect(dataRows(page)).toHaveCount(10)
      await expect(dataRows(page).first()).toContainText('PHOTO-0040')
      await expect(page.getByRole('status')).toContainText('10 of 10 loaded')

      // WHEN: The reader clears the search, scrolls on, then filters the
      // references containing "-001"
      await page.getByRole('searchbox', { name: 'Search photos' }).fill('')
      await expect(dataRows(page)).toHaveCount(25)
      await scrollToLastRow(page)
      await expect(dataRows(page)).toHaveCount(50)
      await filterReferencesContaining(page, '-001')

      // THEN: The ten matches (PHOTO-0010..PHOTO-0019) are shown from the start,
      // not a window 50 rows into them
      await expect(dataRows(page)).toHaveCount(10)
      await expect(dataRows(page).first()).toContainText('PHOTO-0010')
      await expect(loadMore(page)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LOADMORE-012: the footer summary of an infinite grid describes every row of the view, loaded or not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 60 photos scored 60 down to 1 — a total of 1830 — and a
      // grid loading 25 at a time with a total-score summary
      await startServerWithSchema(infiniteApp(25))
      await executeQuery(seedPhotos(60))

      // WHEN: Only the first page is on screen
      await gridReady(page, 25)

      // THEN: The summary is the server's total of all 60 rows, not the 1200 of
      // the 25 loaded (60 + 59 + … + 36)
      expect(await summaryValue(page, 'Total score')).toBe('1830')

      // WHEN: The reader scrolls on to a second page
      await scrollToLastRow(page)
      await expect(dataRows(page)).toHaveCount(50)

      // THEN: The summary has not moved
      expect(await summaryValue(page, 'Total score')).toBe('1830')
    }
  )
})
