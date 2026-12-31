/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-LOAD-MORE —
 * cursor-driven "load more" for system-source components.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-binding.md
 * Decision: DEC-081 (docs/user-stories/decisions.md)
 *
 * A cursor-paginated admin endpoint and a system-source component agree about "there is more"
 * through the cursor alone:
 *
 *   - the endpoints (`GET /api/admin/automations/runs`, `…/forms/submissions`)
 *     answer `{ items, nextCursor }` and report NO total;
 *   - the client keeps that `nextCursor` from the envelope and offers "load more" while there is
 *     one;
 *   - the continuation sends the cursor back, never `page=N`, which those handlers' query
 *     allow-lists DROP.
 *
 * A page-number pager over such an endpoint could only answer wrongly: with no total it would
 * present the page length as one, leave Next disabled, and be served page 1 again for `page=2`.
 *
 * `PaginationStyleSchema`'s `loadMore` value, as the gallery implements it, reveals rows ALREADY
 * FETCHED. This spec is about a FETCH CONTINUATION: rows the server has not sent yet.
 *
 * The config below declares NO cursor option, deliberately (DEC-081): the contract is driven by the
 * response, so these specs assert BEHAVIOR only.
 */

import { expect, test, waitForSettledRuns } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Load More Admin' }

/**
 * A page whose table binds to the CURSOR-paginated admin runs endpoint. `system.query.limit = 5`
 * keeps the seeded fixture small enough to drive a second page deterministically, and — being a
 * STATIC query param merged into every request — needs no schema key of its own.
 *
 * Note there is NO `pagination` block: that block is page-number based, and this endpoint reports
 * no total to number pages from.
 */
const cursorApp = {
  name: 'system-source-load-more-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'views', type: 'number' },
        { name: 'noted', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'bump-views-on-update',
      trigger: {
        type: 'record',
        table: 'articles',
        events: ['update'],
        watchFields: ['views'],
      },
      actions: [
        {
          name: 'noteUpdate',
          type: 'record',
          operator: 'update',
          props: {
            table: 'articles',
            data: { noted: 'yes' },
            filter: { conditions: [{ field: 'views', operator: 'greaterThanOrEqual', value: 0 }] },
          },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'runs-grid-page',
      name: 'runs-grid-page',
      path: '/runs',
      meta: { lang: 'en-US', title: 'Runs', description: 'Cursor-bound run history' },
      components: [
        {
          // The search box above the grid: its query reaches the grid's
          // endpoint as `q` through the `runs` channel.
          type: 'search-input',
          placeholder: 'Search runs',
          publishes: { bindTo: 'runs', param: 'q' },
        },
        {
          type: 'table',
          props: { id: 'runs-grid' },
          dataSource: {
            system: {
              endpoint: '/api/admin/automations/runs',
              rowsKey: 'items',
              idKey: 'id',
              query: { limit: '5' },
              bindTo: 'runs',
              sharedFilter: {},
            },
          },
          columns: [
            { field: 'automationName', label: 'Automation' },
            { field: 'status', label: 'Status' },
          ],
          emptyMessage: 'No runs',
        },
      ],
    },
  ],
} as const

/** Trigger `count` automation runs by creating then updating `count` articles. */
async function seedRuns(page: Page, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    const created = await page.request.post('/api/tables/articles/records', { data: { views: 0 } })
    const body = (await created.json()) as { id?: string | number }
    if (body.id !== undefined) {
      await page.request.patch(`/api/tables/articles/records/${body.id}`, { data: { views: 1 } })
      await waitForSettledRuns(page.request, 'bump-views-on-update', i + 1)
    }
  }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-LOAD-MORE: cursor-driven load more for system sources', () => {
  test(
    'APP-PAGES-SYSTEM-LOAD-MORE-001: a cursor-bound system source offers a load-more affordance when the response carries nextCursor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: more runs than one page holds, so the endpoint returns a cursor
      await startServerWithSchema(cursorApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRuns(page, 8)

      // Positive control: the endpoint really does hand back a cursor. Without
      // this, an absent button below could mean "no cursor was sent" rather than
      // "the client ignored one".
      const probe = (await (
        await page.request.get('/api/admin/automations/runs?limit=5')
      ).json()) as { items: ReadonlyArray<unknown>; nextCursor?: string | null }
      expect(probe.items).toHaveLength(5)
      expect(probe.nextCursor).toBeTruthy()

      // WHEN: the grid renders that first page
      await page.goto('/runs')
      const grid = page.locator('#runs-grid[data-component-type="data-table"]')
      await expect(grid).toBeVisible()
      await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(5)

      // THEN: it offers to fetch the rest. The affordance is derived from the
      // RESPONSE carrying a cursor, never declared optimistically by config.
      await expect(page.getByRole('button', { name: /Load more/i })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SYSTEM-LOAD-MORE-002: activating it forwards the CURSOR (not page=N) and APPENDS the next rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a cursor-bound grid showing its first page of 5
      await startServerWithSchema(cursorApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRuns(page, 8)
      await page.goto('/runs')
      const grid = page.locator('#runs-grid[data-component-type="data-table"]')
      await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(5)
      const firstRowId = (await grid.getByRole('row').nth(1).getAttribute('data-row-id')) ?? ''
      expect(firstRowId).not.toBe('')

      // WHEN: the operator asks for more
      const continuation = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.getByRole('button', { name: /Load more/i }).click()
      const request = await continuation

      // THEN: the request carries the cursor and NOT a page number — `page=N` is the param this
      // handler's allow-list drops, so a pager sending it would be served page 1 again.
      expect(request.url()).toContain('cursor=')
      expect(new URL(request.url()).searchParams.get('page')).toBeNull()

      // AND: the rows APPEND rather than replace. The already-read rows staying
      // put is what makes this a continuation; a re-query that happened to show
      // 8 rows would satisfy a bare count assertion, so the first row's identity
      // is pinned too.
      await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(8)
      await expect(grid.getByRole('row').nth(1)).toHaveAttribute('data-row-id', firstRowId)
    }
  )

  test(
    'APP-PAGES-SYSTEM-LOAD-MORE-003: when the response carries no nextCursor, no affordance is offered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: fewer runs than one page holds, so the endpoint returns no cursor
      await startServerWithSchema(cursorApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRuns(page, 2)

      // Positive control: the endpoint genuinely reports the end of the feed.
      const probe = (await (
        await page.request.get('/api/admin/automations/runs?limit=5')
      ).json()) as { items: ReadonlyArray<unknown>; nextCursor?: string | null }
      expect(probe.items).toHaveLength(2)
      expect(probe.nextCursor ?? null).toBeNull()

      // WHEN: the grid renders
      await page.goto('/runs')
      const grid = page.locator('#runs-grid[data-component-type="data-table"]')
      await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(2)

      // THEN: no load-more. A button here would be an affordance offering rows the server has
      // already said do not exist. The row assertion above is the control that makes this
      // non-vacuous.
      await expect(page.getByRole('button', { name: /Load more/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SYSTEM-LOAD-MORE-004: a cursor-bound component displays no "x of N" total',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a cursor-bound grid with more rows behind the cursor
      await startServerWithSchema(cursorApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRuns(page, 8)

      // WHEN: the operator opens the page holding that grid
      await page.goto('/runs')
      const grid = page.locator('#runs-grid[data-component-type="data-table"]')
      await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(5)

      // THEN: no count summary is rendered. The cursor envelope reports no total, and inventing one
      // from the page length would mislead: an operator reading "of 5" here would conclude the
      // other 3 runs do not exist.
      await expect(page.getByText(/\d+\s*[–-]\s*\d+\s+of\s+\d+/)).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SYSTEM-LOAD-MORE-005: loading more preserves the active filter / sort / search',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a cursor-bound grid narrowed by a search term
      await startServerWithSchema(cursorApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRuns(page, 8)
      await page.goto('/runs')
      const grid = page.locator('#runs-grid[data-component-type="data-table"]')
      await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(5)
      // The term reaching the SERVER is the precondition for everything below —
      // the grid re-reads on it, and that re-read is itself a request to this
      // endpoint. Awaited explicitly because the row assertion cannot witness it:
      // all 8 seeded runs match `bump-views`, so the count is 5 before and after,
      // and an unawaited search would leave its own request to be picked up by
      // the continuation listener armed below.
      const searchApplied = page.waitForRequest(
        (req) =>
          req.url().includes('/api/admin/automations/runs') && req.url().includes('q=bump-views')
      )
      await page.getByRole('searchbox').fill('bump-views')
      await searchApplied
      await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(5)

      // WHEN: the operator continues past the first page
      const continuation = page.waitForRequest((req) =>
        req.url().includes('/api/admin/automations/runs')
      )
      await page.getByRole('button', { name: /Load more/i }).click()
      const url = new URL((await continuation).url())

      // THEN: the continuation carries the SAME query. A continuation that drops
      // the narrowing silently widens the result set mid-scroll, which is how a
      // "load more" quietly becomes a re-query of everything.
      expect(url.searchParams.get('q')).toBe('bump-views')
      expect(url.searchParams.get('cursor')).toBeTruthy()
    }
  )

  // ==========================================================================
  // REGRESSION — ONE workflow across the cursor contract.
  // ==========================================================================
  test(
    'APP-PAGES-SYSTEM-LOAD-MORE-REGRESSION: a cursor-bound grid offers load more, appends by cursor under an active search, invents no total, and stops offering at the end of the feed',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, signIn }) => {
      await test.step('APP-PAGES-SYSTEM-LOAD-MORE-001: with 8 runs behind a 5-row page, the grid offers load more', async () => {
        await startServerWithSchema(cursorApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await seedRuns(page, 8)
        await page.goto('/runs')
        const grid = page.locator('#runs-grid[data-component-type="data-table"]')
        await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(
          5
        )
        await expect(page.getByRole('button', { name: /Load more/i })).toBeVisible()
      })

      await test.step('APP-PAGES-SYSTEM-LOAD-MORE-004: no "x of N" total and no page-number pager are rendered', async () => {
        await expect(page.getByText(/\d+\s*[–-]\s*\d+\s+of\s+\d+/)).toHaveCount(0)
        await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)
      })

      await test.step('APP-PAGES-SYSTEM-LOAD-MORE-005 + APP-PAGES-SYSTEM-LOAD-MORE-002: under an active search, load more forwards the cursor AND the term, and appends', async () => {
        const grid = page.locator('#runs-grid[data-component-type="data-table"]')
        // Await the term reaching the server before arming the continuation
        // listener — see the note in APP-PAGES-SYSTEM-LOAD-MORE-005.
        const searchApplied = page.waitForRequest(
          (req) =>
            req.url().includes('/api/admin/automations/runs') && req.url().includes('q=bump-views')
        )
        await page.getByRole('searchbox').fill('bump-views')
        await searchApplied
        const firstRowId = (await grid.getByRole('row').nth(1).getAttribute('data-row-id')) ?? ''
        const continuation = page.waitForRequest((req) =>
          req.url().includes('/api/admin/automations/runs')
        )
        await page.getByRole('button', { name: /Load more/i }).click()
        const url = new URL((await continuation).url())
        expect(url.searchParams.get('cursor')).toBeTruthy()
        expect(url.searchParams.get('page')).toBeNull()
        expect(url.searchParams.get('q')).toBe('bump-views')
        await expect(grid.getByRole('row').filter({ hasText: 'bump-views-on-update' })).toHaveCount(
          8
        )
        await expect(grid.getByRole('row').nth(1)).toHaveAttribute('data-row-id', firstRowId)
      })

      await test.step('APP-PAGES-SYSTEM-LOAD-MORE-003: at the end of the feed the affordance is gone', async () => {
        await expect(page.getByRole('button', { name: /Load more/i })).toHaveCount(0)
      })
    }
  )
})
