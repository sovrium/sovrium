/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForAnswer } from '@/specs/helpers/first-answers'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the page-size ceiling of a table grid.
 *
 * Source: src/domain/models/app/pages/components/pagination.ts
 *   → src/domain/models/app/pages/components/data-source.ts (`pagination`, `limit`)
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-PAGE-SIZE
 *
 * The records API serves at most 100 rows per request and REFUSES a larger `limit` with a 400
 * (`API-TABLES-RECORDS-LIST-050`) rather than clamping it. A larger page size in the config would
 * only fail when a reader opened the grid, so the ceiling belongs at validate time, where the
 * author reads it, naming the number they may use.
 *
 * `-004` is the control: without it, "refuse every page size" would pass the
 * other three while breaking every grid that declares one.
 *
 * `-005..-007` are the other bound on the same window: `dataSource.limit`, as on a dashboard's
 * "latest drafts" grid of five rows. The cap is the author's: the grid asks for no more than it,
 * shows no more than it, and draws no pager when it fits on one page. With a page size smaller than
 * the cap, the page size sets each page and the cap sets the total — the same `min(limit,
 * pageSize)` the row container applies.
 *
 * `-008..-011` are the grid that declares no `pagination` key at all. The pager belongs to every
 * numbered grid: without it, a register of 30 would show 25 and say nothing of the other five. The
 * binding's page size (`dataSource.pagination.pageSize`) is a page size too: the grid's own key
 * wins when both are written, since it is the one written on the grid.
 *
 * `-011..-016` are the grid whose rows fit on one page, in every app: no page navigation, a count
 * line in its place, no View menu, no checkbox without a bulk verb. A count line says nothing on an
 * embedded one-row grid, so it drops at one row, unless the grid names its rows with `countLabel`:
 * that is a list a reader counts (`-013`). The rail of a grid with several pages is `-007`/`-008`.
 * `-017` is the same rule for assistive technology: a bar with no page to step to is a count line,
 * not a `pagination` landmark.
 */

const photosApp = (pagination: {
  readonly component?: Readonly<Record<string, unknown>> & { readonly pageSize?: number }
  readonly dataSource?: { readonly pageSize: number }
  readonly limit?: number
  /** Grid keys beside the pagination ones, for the one-page chrome criteria. */
  /** A search box above the grid, publishing `q` on it. */
  readonly searchBox?: boolean
  readonly chrome?: {
    readonly viewOptions?: 'toolbar'
    readonly selection?: { readonly mode: 'multiple' }
  }
  /** Read the register through a declared view: no Delete, no Export selected. */
  readonly viewBound?: boolean
}) =>
  ({
    name: 'page-size-window-app',
    tables: [
      {
        name: 'photos',
        permissions: { read: 'all' },
        fields: [{ name: 'reference', type: 'single-line-text', required: true }],
        ...(pagination.viewBound && { views: [{ id: 'register', name: 'register' }] }),
      },
    ],
    pages: [
      {
        name: 'photos',
        path: '/photos',
        meta: { lang: 'en-US', title: 'Photos', description: 'Photo contest' },
        components: [
          ...(pagination.searchBox
            ? [
                {
                  type: 'search-input' as const,
                  placeholder: 'Search photos',
                  publishes: { bindTo: 'register', param: 'q' },
                },
              ]
            : []),
          {
            type: 'table' as const,
            dataSource: {
              table: 'photos',
              ...(pagination.viewBound && { view: 'register' }),
              ...(pagination.searchBox && { bindTo: 'register', sharedFilter: {} }),
              ...(pagination.dataSource && { pagination: pagination.dataSource }),
              ...(pagination.limit !== undefined && { limit: pagination.limit }),
            },
            columns: [{ field: 'reference', label: 'Reference' }],
            ...(pagination.component && { pagination: pagination.component }),
            ...pagination.chrome,
          },
        ],
      },
    ],
  }) as const

/** 120 photos, PHOTO-0001..PHOTO-0120, in id order. */
const SEED_120 =
  "INSERT INTO photos (reference) SELECT 'PHOTO-' || lpad(g::text, 4, '0') FROM generate_series(1, 120) AS g"

/** 30 photos, PHOTO-0001..PHOTO-0030: one row past a page of 25, five past it. */
const SEED_30 =
  "INSERT INTO photos (reference) SELECT 'PHOTO-' || lpad(g::text, 4, '0') FROM generate_series(1, 30) AS g"

/** One photo: a register with a single row. */
const SEED_1 = "INSERT INTO photos (reference) VALUES ('PHOTO-0001')"

/** Three photos: a register that fits on any page. */
const SEED_3 =
  "INSERT INTO photos (reference) VALUES ('PHOTO-0001'), ('PHOTO-0002'), ('PHOTO-0003')"

/**
 * The query of the grid's first records-list read of `photos`, whichever
 * door carried its answer: the page's data block (the server read it as the
 * reader, keyed by the GET the grid would send) or the grid's own request.
 */
const photosListQuery = (page: Page): Promise<URLSearchParams> =>
  waitForAnswer(page, (path) => path === '/api/tables/photos/records').then(
    (answer) => new URLSearchParams(answer.query)
  )

const dataRows = (page: Page) => page.locator('tbody tr[data-row-id]')

/**
 * A dashboard's "latest drafts" grid: filtered, sorted newest first, and capped with
 * `dataSource.limit`. `pagination` is only declared where a criterion needs the pager drawn.
 */
const latestDraftsApp = (pagination?: { readonly pageSize: number }) =>
  ({
    name: 'latest-drafts-app',
    tables: [
      {
        name: 'posts',
        permissions: { read: 'all' },
        fields: [
          { name: 'title', type: 'single-line-text', required: true },
          { name: 'status', type: 'single-select', options: ['draft', 'published'] },
          { name: 'last_edited', type: 'datetime' },
        ],
      },
    ],
    pages: [
      {
        name: 'dashboard',
        path: '/dashboard',
        meta: { lang: 'en-US', title: 'Dashboard', description: 'Editorial dashboard' },
        components: [
          {
            type: 'table' as const,
            dataSource: {
              table: 'posts',
              filter: [{ field: 'status', operator: 'eq' as const, value: 'draft' }],
              sort: [{ field: 'last_edited', direction: 'desc' as const }],
              limit: 5,
            },
            columns: [{ field: 'title', label: 'Title' }],
            ...(pagination && { pagination }),
          },
        ],
      },
    ],
  }) as const

/**
 * Eight drafts edited one day apart (Draft 01 oldest, Draft 08 newest), and
 * three published posts edited AFTER every draft — so a grid that drops the
 * filter, or the sort, or the cap, shows a different first five.
 */
const SEED_POSTS = [
  `INSERT INTO posts (title, status, last_edited)
   SELECT 'Draft ' || lpad(g::text, 2, '0'), 'draft', TIMESTAMP '2026-09-01 09:00:00' + (g || ' days')::interval
   FROM generate_series(1, 8) AS g`,
  `INSERT INTO posts (title, status, last_edited)
   SELECT 'Published ' || lpad(g::text, 2, '0'), 'published', TIMESTAMP '2026-09-20 09:00:00' + (g || ' days')::interval
   FROM generate_series(1, 3) AS g`,
]

/** The query of the grid's first records-list read of `posts`, whichever door carried it. */
const postsListQuery = (page: Page): Promise<URLSearchParams> =>
  waitForAnswer(page, (path) => path === '/api/tables/posts/records').then(
    (answer) => new URLSearchParams(answer.query)
  )

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-PAGE-SIZE: Page size window', () => {
  test(
    'APP-PAGES-DATATABLE-PAGESIZE-001: a grid offers its page size, 25, 50 and 100 rows per page, each once and in increasing order, and serves the size the reader picks',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a register of 120 photos in a grid of 30 rows a page,
      // which declares no list of page sizes
      await startServerWithSchema(photosApp({ component: { pageSize: 30 } }))
      await executeQuery(SEED_120)

      // WHEN: the organiser opens the register
      await page.goto('/photos')
      await expect(dataRows(page)).toHaveCount(30)

      // THEN: the page-size choice offers the grid's own size among 25, 50 and
      // 100, in increasing order
      const sizes = page.locator('select[data-page-size]')
      await expect(sizes.locator('option')).toHaveText([
        '25 / page',
        '30 / page',
        '50 / page',
        '100 / page',
      ])

      // WHEN: the organiser picks 50 rows a page
      await sizes.selectOption({ label: '50 / page' })

      // THEN: the grid shows 50 rows and counts the whole register
      await expect(dataRows(page)).toHaveCount(50)
      await expect(page.locator('[data-pagination]')).toContainText('1–50 of 120')

      // GIVEN: the same register in a grid whose page size is one of the offered sizes
      await startServerWithSchema(photosApp({ component: { pageSize: 25 } }), {
        freshDatabase: true,
      })
      await executeQuery(SEED_120)

      // WHEN: the organiser opens it
      await page.goto('/photos')

      // THEN: 25 is offered once
      await expect(page.locator('select[data-page-size] option')).toHaveText([
        '25 / page',
        '50 / page',
        '100 / page',
      ])
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-002: a grid pageSize above 100 is refused at validation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a grid whose default page is 150 rows
      // WHEN: the config is validated
      // THEN: it is refused, naming the ceiling
      await expect(
        startServerWithSchema(photosApp({ component: { pageSize: 150 } }))
      ).rejects.toThrow(/(?=[\s\S]*\b150\b)(?=[\s\S]*\b100\b)(?=[\s\S]*pageSize)/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-003: a dataSource pagination pageSize above 100 is refused at validation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same ceiling crossed on the binding rather than the grid
      // WHEN: the config is validated
      // THEN: it is refused too — the binding feeds the same request
      await expect(
        startServerWithSchema(photosApp({ dataSource: { pageSize: 150 } }))
      ).rejects.toThrow(/(?=[\s\S]*\b150\b)(?=[\s\S]*\b100\b)(?=[\s\S]*pageSize)/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-004: page sizes up to 100 are accepted, and a 100-row page is served in full',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the ceiling itself, chosen as the default
      await startServerWithSchema(photosApp({ component: { pageSize: 100 } }))
      await executeQuery(SEED_120)

      // WHEN: the grid renders
      await page.goto('/photos')

      // THEN: the first page holds exactly 100 rows, PHOTO-0001..PHOTO-0100
      await expect(dataRows(page)).toHaveCount(100)
      await expect(dataRows(page).first()).toContainText('PHOTO-0001')
      await expect(dataRows(page).last()).toContainText('PHOTO-0100')

      // AND: the pager counts the whole set, and 100 is offered once among the
      // engine's sizes
      await expect(page.locator('[data-pagination]')).toContainText('1–100 of 120')
      await expect(page.locator('select[data-page-size] option')).toHaveText([
        '25 / page',
        '50 / page',
        '100 / page',
      ])
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-005: a grid declaring dataSource.limit asks for that many rows and shows no more',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a "latest drafts" grid capped at 5, with no pagination declared,
      // over eight drafts and three newer published posts
      await startServerWithSchema(latestDraftsApp())
      for (const statement of SEED_POSTS) await executeQuery(statement)

      // WHEN: the dashboard renders
      const query = postsListQuery(page)
      await page.goto('/dashboard')

      // THEN: the grid asks the records API for 5 rows — not its default page of 25
      expect((await query).get('limit')).toBe('5')

      // AND: it shows exactly the five most recently edited drafts, newest first
      await expect(dataRows(page)).toHaveCount(5)
      await expect(dataRows(page).first()).toContainText('Draft 08')
      await expect(dataRows(page).last()).toContainText('Draft 04')
      await expect(page.getByRole('table')).not.toContainText('Draft 03')
      await expect(page.getByRole('table')).not.toContainText('Published')
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-006: a limit no larger than the page size leaves nothing to page through, so no pager is drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same grid capped at 5, this time declaring a 25-row page
      await startServerWithSchema(latestDraftsApp({ pageSize: 25 }))
      for (const statement of SEED_POSTS) await executeQuery(statement)

      // WHEN: the dashboard renders
      const query = postsListQuery(page)
      await page.goto('/dashboard')

      // THEN: the cap still wins over the page size on the wire
      expect((await query).get('limit')).toBe('5')

      // AND: the five rows are all there is, so no pager offers a next page —
      // drawn, it would count the eight drafts and send the reader past the cap
      await expect(dataRows(page)).toHaveCount(5)
      await expect(dataRows(page).first()).toContainText('Draft 08')
      await expect(page.locator('[data-pagination]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-007: with a page size smaller than the limit, pages are page-size long and the pager counts no more than the limit',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 120 photos, a grid capped at 12 and paged by 5
      await startServerWithSchema(photosApp({ component: { pageSize: 5 }, limit: 12 }))
      await executeQuery(SEED_120)

      // WHEN: the grid renders its first page
      const query = page.waitForRequest((r) =>
        /\/api\/tables\/photos\/records$/.test(new URL(r.url()).pathname)
      )
      await page.goto('/photos')

      // THEN: a page is 5 rows, asked for as 5
      expect(new URL((await query).url()).searchParams.get('limit')).toBe('5')
      await expect(dataRows(page)).toHaveCount(5)
      await expect(dataRows(page).first()).toContainText('PHOTO-0001')

      // AND: the pager counts the 12 the author capped the grid at, not the 120 stored
      const pager = page.locator('[data-pagination]')
      await expect(pager).toContainText(/1–5 of 12(?!\d)/)
      await expect(pager).toContainText(/Page 1 of 3(?!\d)/)

      // WHEN: the reader steps to the last page
      await page.getByRole('button', { name: 'Next page' }).click()
      await page.getByRole('button', { name: 'Next page' }).click()

      // THEN: it holds the two rows left under the cap, and the pager stops there
      await expect(pager).toContainText('11–12 of 12')
      await expect(dataRows(page)).toHaveCount(2)
      await expect(dataRows(page).first()).toContainText('PHOTO-0011')
      await expect(dataRows(page).last()).toContainText('PHOTO-0012')
      await expect(page.getByRole('table')).not.toContainText('PHOTO-0013')
      await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-008: a grid declaring no pagination draws its pager, and the pager reaches the rows past the first page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 30 photos in a grid that declares no pagination key
      await startServerWithSchema(photosApp({}))
      await executeQuery(SEED_30)

      // WHEN: the organiser opens the register
      const query = photosListQuery(page)
      await page.goto('/photos')

      // THEN: the grid asks for its default page of 25 and draws those 25
      expect((await query).get('limit')).toBe('25')
      await expect(dataRows(page)).toHaveCount(25)
      await expect(dataRows(page).last()).toContainText('PHOTO-0025')

      // AND: the bottom bar says where she is in the register, so the page shows that five more
      // exist.
      const pager = page.locator('[data-pagination]')
      await expect(pager).toContainText(/1–25 of 30(?!\d)/)

      // WHEN: she steps to the next page
      await page.getByRole('button', { name: 'Next page' }).click()

      // THEN: the last five photos are there, and the pager stops
      await expect(pager).toContainText('26–30 of 30')
      await expect(dataRows(page)).toHaveCount(5)
      await expect(dataRows(page).first()).toContainText('PHOTO-0026')
      await expect(dataRows(page).last()).toContainText('PHOTO-0030')
      await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-009: a page size written on the binding sets the rows the grid asks for and draws its pager',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 120 photos in a grid whose binding asks for pages of 50,
      // and no grid-level pagination key. 120 spans pages at 50, so the pager is
      // drawn (a register that fits one page draws a count line instead, -011)
      await startServerWithSchema(photosApp({ dataSource: { pageSize: 50 } }))
      await executeQuery(SEED_120)

      // WHEN: the register renders
      const query = photosListQuery(page)
      await page.goto('/photos')

      // THEN: the grid asks for 50 rows, not the default 25, and draws all 50,
      // the 50th included
      expect((await query).get('limit')).toBe('50')
      await expect(dataRows(page)).toHaveCount(50)
      await expect(dataRows(page).last()).toContainText('PHOTO-0050')

      // AND: the bottom bar is drawn and pages the whole register by 50
      const pager = page.locator('[data-pagination]')
      await expect(pager).toContainText(/1–50 of 120(?!\d)/)
      await expect(pager).toContainText('Page 1 of 3')
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-010: with a page size on the grid and another on its binding, the grid key decides the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 30 photos, a grid paged by 10 whose binding says 50
      await startServerWithSchema(
        photosApp({ component: { pageSize: 10 }, dataSource: { pageSize: 50 } })
      )
      await executeQuery(SEED_30)

      // WHEN: the register renders
      const query = photosListQuery(page)
      await page.goto('/photos')

      // THEN: the grid's own key wins: pages of 10, asked for as 10. It is the guard that reading
      // the binding's page size never overrides the one written on the grid.
      expect((await query).get('limit')).toBe('10')
      await expect(dataRows(page)).toHaveCount(10)
      await expect(page.locator('[data-pagination]')).toContainText(/1–10 of 30(?!\d)/)
      await expect(page.locator('[data-pagination]')).toContainText(/Page 1 of 3(?!\d)/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-011: a grid whose rows fit on one page draws no page navigation and says how many rows it holds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three photos in a grid that declares no pagination key
      await startServerWithSchema(photosApp({}))
      await executeQuery(SEED_3)

      // WHEN: the register renders
      await page.goto('/photos')

      // THEN: the three rows are drawn
      await expect(dataRows(page)).toHaveCount(3)

      // AND: one line counts them, plural-aware
      await expect(page.getByText('3 rows', { exact: true })).toBeVisible()

      // AND: nothing offers a page to step to, or numbers the only one there is
      await expect(
        page.getByRole('button', { name: /(First|Previous|Next|Last) page/ })
      ).toHaveCount(0)
      await expect(page.getByText(/Page 1 of 1/)).toHaveCount(0)
      await expect(page.getByText(/1–3 of 3/)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-012: a one-row grid embedded in a page carries no count line',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid naming no noun for its rows, holding a single photo
      await startServerWithSchema(photosApp({}))
      await executeQuery(SEED_1)

      // WHEN: the page renders
      await page.goto('/photos')

      // THEN: the row is drawn
      await expect(dataRows(page)).toHaveCount(1)

      // AND: no line beneath it restates what the reader can see
      await expect(page.getByText(/^1 (row|record)$/)).toHaveCount(0)
      await expect(page.getByText(/1–1 of 1/)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-013: a grid naming its rows with countLabel counts them in that noun, in the singular at one row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a register that names what it holds, with one photo
      const base = photosApp({})
      const [register] = base.pages[0].components
      await startServerWithSchema({
        ...base,
        pages: [
          {
            ...base.pages[0],
            components: [
              {
                ...register,
                countLabel: { one: '{count} photo', other: '{count} photos' },
              },
            ],
          },
        ],
      } as unknown as AppEncoded)
      await executeQuery(SEED_1)

      // WHEN: the page renders
      await page.goto('/photos')

      // THEN: the row is counted in its noun, with no page navigation
      await expect(dataRows(page)).toHaveCount(1)
      await expect(page.getByText('1 photo', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Next page' })).toHaveCount(0)

      // WHEN: two more photos arrive
      await executeQuery("INSERT INTO photos (reference) VALUES ('PHOTO-0002'), ('PHOTO-0003')")
      await page.reload()

      // THEN: the noun takes its plural
      await expect(page.getByText('3 photos', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-014: a toolbar View menu is drawn only on a grid with more than one page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid gathering its options into a toolbar View menu, with three rows
      const view = page.getByRole('button', { name: 'View', exact: true })
      await startServerWithSchema(
        photosApp({ component: { pageSize: 10 }, chrome: { viewOptions: 'toolbar' } })
      )
      await executeQuery(SEED_3)

      // WHEN: the rows fit on one page
      await page.goto('/photos')
      await expect(dataRows(page)).toHaveCount(3)

      // THEN: there is no View menu to open
      await expect(view).toHaveCount(0)

      // WHEN: the same grid holds thirty rows, on three pages
      await executeQuery(SEED_30)
      await page.goto('/photos')
      await expect(dataRows(page)).toHaveCount(10)

      // THEN: the View menu is drawn, once
      await expect(view).toHaveCount(1)
      await expect(view).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-015: a grid of several pages narrowed by a search keeps its View menu',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: thirty photos on pages of ten, with a search box and a View menu
      await startServerWithSchema(
        photosApp({
          component: { pageSize: 10 },
          searchBox: true,
          chrome: { viewOptions: 'toolbar' },
        })
      )
      await executeQuery(SEED_30)
      await page.goto('/photos')
      await expect(dataRows(page)).toHaveCount(10)

      // WHEN: the reader narrows the register to a single photo
      await page.getByRole('searchbox', { name: 'Search photos' }).fill('PHOTO-0007')
      await expect(dataRows(page)).toHaveCount(1)

      // THEN: the View menu stays: the dataset still spans pages, and a reader
      // who hid a field must keep the way back to it
      await expect(page.getByRole('button', { name: 'View', exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-016: a grid with row selection and no bulk verb draws no checkboxes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the register read through a declared view, with multiple
      // selection and no bulk action. A view-bound grid offers neither the
      // built-in Delete nor Export selected, and publishes no selection: no
      // verb acts on checked rows
      await startServerWithSchema(
        photosApp({ viewBound: true, chrome: { selection: { mode: 'multiple' } } })
      )
      await executeQuery(SEED_3)

      // WHEN: the register renders
      await page.goto('/photos')
      await expect(dataRows(page)).toHaveCount(3)

      // THEN: neither the rows nor the header offer a selection nothing can use
      await expect(page.getByRole('checkbox')).toHaveCount(0)
      await expect(page.locator('input[type="checkbox"]')).toHaveCount(0)

      // AND (control): the same selection on the register read from its table
      // keeps its checkboxes, since Export selected acts on the checked rows.
      // Without it, a grid that dropped `selection` altogether would pass above
      await startServerWithSchema(photosApp({ chrome: { selection: { mode: 'multiple' } } }), {
        freshDatabase: true,
      })
      await executeQuery(SEED_3)
      await page.goto('/photos')
      await expect(dataRows(page)).toHaveCount(3)
      await expect(dataRows(page).getByRole('checkbox')).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-017: a grid whose rows fit on one page announces no pagination landmark, and becomes one once it spans pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // The bar under the grid, whichever role it takes: the same element in
      // both states, so menus and focus inside it survive a change of page count
      const bar = page.locator('[data-slot="data-table-pagination"]')
      const landmark = page.getByRole('navigation', { name: 'pagination' })

      // GIVEN: three photos in a grid paged by the default 25
      await startServerWithSchema(photosApp({}))
      await executeQuery(SEED_3)

      // WHEN: the register renders
      await page.goto('/photos')
      await expect(dataRows(page)).toHaveCount(3)

      // THEN: the bar is there, holding the count line (the positive control:
      // without it, a grid that drew no bar at all would pass below)
      await expect(bar).toHaveCount(1)
      await expect(bar).toContainText('3 rows')

      // AND: a screen reader's landmark list offers no "pagination" region with
      // nothing to step through, named or not
      await expect(landmark).toHaveCount(0)
      await expect(page.getByRole('navigation')).toHaveCount(0)

      // WHEN: thirty more photos arrive, so the register spans two pages
      await executeQuery(SEED_30)
      await page.reload()
      await expect(dataRows(page)).toHaveCount(25)

      // THEN: the same bar is now the pagination landmark, with its steps in it
      await expect(bar).toHaveCount(1)
      await expect(landmark).toHaveCount(1)
      await expect(landmark).toContainText(/Page 1 of 2(?!\d)/)
      await expect(landmark.getByRole('button', { name: 'Next page' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-018: a grid declaring pageSizeOptions is refused at validation, naming the sizes every grid offers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a grid still listing its own page sizes
      // WHEN: the config is validated
      // THEN: it is refused, and the message names the sizes offered instead
      await expect(
        startServerWithSchema(
          photosApp({ component: { pageSize: 10, pageSizeOptions: [10, 25, 50] } })
        )
      ).rejects.toThrow(/`pageSizeOptions` has been removed[\s\S]*25, 50 and 100/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-019: on a phone the pager keeps one line and draws no page-size choice, and the grid serves its own page size',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a register of 120 photos in a grid of 30 rows a page,
      // opened on a phone
      await startServerWithSchema(photosApp({ component: { pageSize: 30 } }))
      await executeQuery(SEED_120)
      await page.setViewportSize({ width: 375, height: 812 })

      // WHEN: the organiser opens the register
      await page.goto('/photos')
      await expect(dataRows(page)).toHaveCount(30)

      // THEN: the pager counts the register and steps to the next page, and it
      // offers no page-size choice: the grid serves its own 30 rows a page
      const pager = page.locator('[data-pagination]')
      await expect(pager).toContainText('1–30 of 120')
      await expect(page.locator('select[data-page-size]')).toHaveCount(0)
      await pager.getByRole('button', { name: 'Next page' }).click()
      await expect(pager).toContainText('31–60 of 120')

      // AND: the same grid on a wide window offers the choice (the control)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/photos')
      await expect(page.locator('select[data-page-size]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-PAGESIZE-REGRESSION: an author is told the page-size ceiling at validation, a grid at the ceiling serves it, and a grid capped by its limit pages within it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await test.step('APP-PAGES-DATATABLE-PAGESIZE-001: a grid offers its page size, 25, 50 and 100 rows per page, in increasing order, and serves the size the reader picks', async () => {
        await startServerWithSchema(photosApp({ component: { pageSize: 30 } }))
        await executeQuery(SEED_120)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(30)
        const sizes = page.locator('select[data-page-size]')
        await expect(sizes.locator('option')).toHaveText([
          '25 / page',
          '30 / page',
          '50 / page',
          '100 / page',
        ])
        await sizes.selectOption({ label: '50 / page' })
        await expect(dataRows(page)).toHaveCount(50)
        await expect(page.locator('[data-pagination]')).toContainText('1–50 of 120')
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-002: a grid pageSize above 100 is refused at validation', async () => {
        await expect(
          startServerWithSchema(photosApp({ component: { pageSize: 150 } }))
        ).rejects.toThrow(/\b100\b/)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-003: a dataSource pagination pageSize above 100 is refused at validation', async () => {
        await expect(
          startServerWithSchema(photosApp({ dataSource: { pageSize: 150 } }))
        ).rejects.toThrow(/\b100\b/)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-018: a grid declaring pageSizeOptions is refused at validation, naming the sizes every grid offers', async () => {
        await expect(
          startServerWithSchema(
            photosApp({ component: { pageSize: 10, pageSizeOptions: [10, 25, 50] } })
          )
        ).rejects.toThrow(/`pageSizeOptions` has been removed[\s\S]*25, 50 and 100/)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-004: page sizes up to 100 are accepted, and a 100-row page is served in full', async () => {
        await startServerWithSchema(photosApp({ component: { pageSize: 100 } }), {
          freshDatabase: true,
        })
        await executeQuery(SEED_120)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(100)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-005: a grid declaring dataSource.limit asks for that many rows and shows no more', async () => {
        await startServerWithSchema(latestDraftsApp(), { freshDatabase: true })
        for (const statement of SEED_POSTS) await executeQuery(statement)
        const query = postsListQuery(page)
        await page.goto('/dashboard')
        expect((await query).get('limit')).toBe('5')
        await expect(dataRows(page)).toHaveCount(5)
        await expect(dataRows(page).first()).toContainText('Draft 08')
        await expect(page.getByRole('table')).not.toContainText('Published')
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-006: a limit no larger than the page size leaves nothing to page through, so no pager is drawn', async () => {
        await startServerWithSchema(latestDraftsApp({ pageSize: 25 }), { freshDatabase: true })
        for (const statement of SEED_POSTS) await executeQuery(statement)
        await page.goto('/dashboard')
        await expect(dataRows(page)).toHaveCount(5)
        await expect(page.locator('[data-pagination]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-007: with a page size smaller than the limit, pages are page-size long and the pager counts no more than the limit', async () => {
        await startServerWithSchema(photosApp({ component: { pageSize: 5 }, limit: 12 }), {
          freshDatabase: true,
        })
        await executeQuery(SEED_120)
        await page.goto('/photos')
        const pager = page.locator('[data-pagination]')
        await expect(dataRows(page)).toHaveCount(5)
        await expect(pager).toContainText(/1–5 of 12(?!\d)/)
        await page.getByRole('button', { name: 'Next page' }).click()
        await page.getByRole('button', { name: 'Next page' }).click()
        await expect(dataRows(page)).toHaveCount(2)
        await expect(dataRows(page).last()).toContainText('PHOTO-0012')
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-008: a grid declaring no pagination draws its pager, and the pager reaches the rows past the first page', async () => {
        await startServerWithSchema(photosApp({}), { freshDatabase: true })
        await executeQuery(SEED_30)
        const query = photosListQuery(page)
        await page.goto('/photos')
        expect((await query).get('limit')).toBe('25')
        const pager = page.locator('[data-pagination]')
        await expect(pager).toContainText(/1–25 of 30(?!\d)/)
        await page.getByRole('button', { name: 'Next page' }).click()
        await expect(pager).toContainText('26–30 of 30')
        await expect(dataRows(page).last()).toContainText('PHOTO-0030')
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-009: a page size written on the binding sets the rows the grid asks for and draws its pager', async () => {
        await startServerWithSchema(photosApp({ dataSource: { pageSize: 50 } }), {
          freshDatabase: true,
        })
        await executeQuery(SEED_120)
        const query = photosListQuery(page)
        await page.goto('/photos')
        expect((await query).get('limit')).toBe('50')
        await expect(dataRows(page)).toHaveCount(50)
        await expect(page.locator('[data-pagination]')).toContainText(/1–50 of 120(?!\d)/)
        await expect(page.locator('[data-pagination]')).toContainText('Page 1 of 3')
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-010: with a page size on the grid and another on its binding, the grid key decides the page', async () => {
        await startServerWithSchema(
          photosApp({ component: { pageSize: 10 }, dataSource: { pageSize: 50 } }),
          { freshDatabase: true }
        )
        await executeQuery(SEED_30)
        const query = photosListQuery(page)
        await page.goto('/photos')
        expect((await query).get('limit')).toBe('10')
        await expect(dataRows(page)).toHaveCount(10)
        await expect(page.locator('[data-pagination]')).toContainText(/1–10 of 30(?!\d)/)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-015: a grid of several pages narrowed by a search keeps its View menu', async () => {
        await startServerWithSchema(
          photosApp({
            component: { pageSize: 10 },
            searchBox: true,
            chrome: { viewOptions: 'toolbar' },
          }),
          { freshDatabase: true }
        )
        await executeQuery(SEED_30)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(10)
        await page.getByRole('searchbox', { name: 'Search photos' }).fill('PHOTO-0007')
        await expect(dataRows(page)).toHaveCount(1)
        await expect(page.getByRole('button', { name: 'View', exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-011: a grid whose rows fit on one page draws no page navigation and says how many rows it holds', async () => {
        await startServerWithSchema(photosApp({}), { freshDatabase: true })
        await executeQuery(SEED_3)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(3)
        await expect(page.getByText('3 rows', { exact: true })).toBeVisible()
        await expect(
          page.getByRole('button', { name: /(First|Previous|Next|Last) page/ })
        ).toHaveCount(0)
        await expect(page.getByText(/Page 1 of 1/)).toHaveCount(0)
        await expect(page.getByText(/1–3 of 3/)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-017: a grid whose rows fit on one page announces no pagination landmark, and becomes one once it spans pages', async () => {
        // Same boot and rows as the step above: three photos on one page
        const bar = page.locator('[data-slot="data-table-pagination"]')
        const landmark = page.getByRole('navigation', { name: 'pagination' })
        await expect(bar).toHaveCount(1)
        await expect(bar).toContainText('3 rows')
        await expect(landmark).toHaveCount(0)
        await expect(page.getByRole('navigation')).toHaveCount(0)
        await executeQuery(SEED_30)
        await page.reload()
        await expect(dataRows(page)).toHaveCount(25)
        await expect(bar).toHaveCount(1)
        await expect(landmark).toHaveCount(1)
        await expect(landmark).toContainText(/Page 1 of 2(?!\d)/)
        await expect(landmark.getByRole('button', { name: 'Next page' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-012: a one-row grid embedded in a page carries no count line', async () => {
        await startServerWithSchema(photosApp({}), { freshDatabase: true })
        await executeQuery(SEED_1)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(1)
        await expect(page.getByText(/^1 (row|record)$/)).toHaveCount(0)
        await expect(page.getByText(/1–1 of 1/)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-013: a grid naming its rows with countLabel counts them in that noun, in the singular at one row', async () => {
        const base = photosApp({})
        const [register] = base.pages[0].components
        await startServerWithSchema(
          {
            ...base,
            pages: [
              {
                ...base.pages[0],
                components: [
                  {
                    ...register,
                    countLabel: { one: '{count} photo', other: '{count} photos' },
                  },
                ],
              },
            ],
          } as unknown as AppEncoded,
          { freshDatabase: true }
        )
        await executeQuery(SEED_1)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(1)
        await expect(page.getByText('1 photo', { exact: true })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Next page' })).toHaveCount(0)
        await executeQuery("INSERT INTO photos (reference) VALUES ('PHOTO-0002'), ('PHOTO-0003')")
        await page.reload()
        await expect(page.getByText('3 photos', { exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-014: a toolbar View menu is drawn only on a grid with more than one page', async () => {
        const view = page.getByRole('button', { name: 'View', exact: true })
        await startServerWithSchema(
          photosApp({ component: { pageSize: 10 }, chrome: { viewOptions: 'toolbar' } }),
          { freshDatabase: true }
        )
        await executeQuery(SEED_3)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(3)
        await expect(view).toHaveCount(0)
        await executeQuery(SEED_30)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(10)
        await expect(view).toHaveCount(1)
        await expect(view).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-016: a grid with row selection and no bulk verb draws no checkboxes', async () => {
        await startServerWithSchema(
          photosApp({ viewBound: true, chrome: { selection: { mode: 'multiple' } } }),
          { freshDatabase: true }
        )
        await executeQuery(SEED_3)
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(3)
        await expect(page.getByRole('checkbox')).toHaveCount(0)
        await expect(page.locator('input[type="checkbox"]')).toHaveCount(0)
        await startServerWithSchema(photosApp({ chrome: { selection: { mode: 'multiple' } } }), {
          freshDatabase: true,
        })
        await executeQuery(SEED_3)
        await page.goto('/photos')
        await expect(dataRows(page).getByRole('checkbox')).toHaveCount(3)
      })

      await test.step('APP-PAGES-DATATABLE-PAGESIZE-019: on a phone the pager keeps one line and draws no page-size choice, and the grid serves its own page size', async () => {
        await startServerWithSchema(photosApp({ component: { pageSize: 30 } }), {
          freshDatabase: true,
        })
        await executeQuery(SEED_120)
        await page.setViewportSize({ width: 375, height: 812 })
        await page.goto('/photos')
        await expect(dataRows(page)).toHaveCount(30)
        const pager = page.locator('[data-pagination]')
        await expect(pager).toContainText('1–30 of 120')
        await expect(page.locator('select[data-page-size]')).toHaveCount(0)
        await pager.getByRole('button', { name: 'Next page' }).click()
        await expect(pager).toContainText('31–60 of 120')
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/photos')
        await expect(page.locator('select[data-page-size]')).toHaveCount(1)
      })
    }
  )
})
