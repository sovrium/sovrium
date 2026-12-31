/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  expectNoRawJson,
  expectRateLimitToast,
  spendWriteBudget,
  toastMessages,
  WRITE_BUDGET_ENV,
} from '@/specs/fixtures/write-budget'
import type { Page, Response } from '@playwright/test'

// Stays on the spawned server: its regression fails in-process (a rendered or rate-limited result differs from the spawned server).

/**
 * E2E specs for a grid's deletes when the writes were too many.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-WRITE-LIMIT
 *
 * A reader who selects many records to delete never meets a page that breaks
 * on "Too many requests". Every record write a reader makes
 * draws on one budget (API-TABLES-RATE-010), so a grid must spend as little of
 * it as the reader's intent needs, and say so in words when it is spent:
 *
 * - a delete of the selected rows is ONE request, whatever the number of rows;
 * - a refused bulk delete or row delete shows a toast naming how many seconds
 *   to wait, in the page's language, and the grid keeps working — its rows,
 *   its selection, its buttons;
 * - nothing ever prints the records API's raw answer.
 *
 * Each refusal spec spends the reader's write budget through the BROWSER's
 * request context first (`spendWriteBudget`), so the next write the page makes
 * is the one refused.
 */

/** A florist's order book: a grid of orders with a bulk delete and a per-row remove. */
const orderBookApp = (lang: 'en-GB' | 'fr-FR') =>
  ({
    name: 'florist-orders',
    tables: [
      {
        id: 1,
        name: 'orders',
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        fields: [{ id: 1, name: 'customer', type: 'single-line-text' }],
      },
    ],
    pages: [
      {
        name: 'orders',
        path: '/orders',
        meta: {
          lang,
          title: lang === 'fr-FR' ? 'Commandes' : 'Orders',
          description: 'Orders of the florist',
        },
        components: [
          {
            type: 'table',
            dataSource: { table: 'orders' },
            selection: { mode: 'multiple', showCheckboxes: true },
            columns: [
              { field: 'customer', label: lang === 'fr-FR' ? 'Client' : 'Customer' },
              {
                type: 'actions',
                label: 'Actions',
                actions: [
                  {
                    label: lang === 'fr-FR' ? 'Retirer' : 'Remove',
                    icon: 'x',
                    action: { type: 'crud', operation: 'delete', table: 'orders' },
                  },
                ],
              },
            ],
            bulkActions: [
              {
                label: lang === 'fr-FR' ? 'Supprimer la sélection' : 'Delete selected',
                icon: 'trash',
                action: { type: 'crud', operation: 'delete', table: 'orders' },
              },
            ],
          },
        ],
      },
    ],
  }) as const

const SIX_ORDERS = [
  "INSERT INTO orders (id, customer) VALUES (1, 'Maison Verlaine')",
  "INSERT INTO orders (id, customer) VALUES (2, 'Atelier Roux')",
  "INSERT INTO orders (id, customer) VALUES (3, 'Café des Arts')",
  "INSERT INTO orders (id, customer) VALUES (4, 'Hôtel Lumen')",
  "INSERT INTO orders (id, customer) VALUES (5, 'Brasserie Orme')",
  "INSERT INTO orders (id, customer) VALUES (6, 'Cabinet Martin')",
]

/** The grid's order rows: the rows with a selection checkbox, not the create row below them. */
const orderRows = (page: Page) =>
  page.locator('tbody tr', { has: page.locator('input[type="checkbox"]') })

/** Tick the checkbox of each named customer's row. */
const select = async (page: Page, customers: readonly string[]) => {
  for (const customer of customers) {
    await page.locator('tbody tr', { hasText: customer }).locator('input[type="checkbox"]').check()
  }
}

const LIVE_ORDERS = 'SELECT count(*) AS n FROM orders WHERE deleted_at IS NULL'

/**
 * Press a bulk delete and see the question it asks first, in the selection bar
 * (a bulk delete always asks before it runs). Returns the answer that sends the
 * write: a button carrying the action's own label.
 */
const askBulkDelete = async (page: Page, label: string, question: string) => {
  const bar = page.locator('[data-slot="data-table-bulk-actions"]')
  await bar.getByRole('button', { name: label, exact: true }).click()
  await expect(bar).toContainText(question)
  return bar.getByRole('button', { name: label, exact: true })
}

/**
 * A journal whose posts list is a paged grid, with a row click that opens the post and a confirmed
 * Delete on every row. Editors read, update and delete posts.
 */
const DELETE_PROMPT = 'Delete this post? It leaves the journal at once.'

const journalApp = {
  name: 'journal',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'posts',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'author', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
  ],
  pages: [
    {
      name: 'posts',
      path: '/posts',
      meta: { lang: 'en-GB', title: 'Posts', description: 'Every post of the journal' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'posts' },
          pagination: { pageSize: 25 },
          onRowClick: { type: 'navigate' as const, path: '/posts/$record.id' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'author', label: 'Author' },
            {
              type: 'actions' as const,
              label: 'Actions',
              actions: [
                {
                  label: 'Delete',
                  variant: 'destructive' as const,
                  confirm: DELETE_PROMPT,
                  action: { type: 'crud' as const, operation: 'delete' as const, table: 'posts' },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'post',
      path: '/posts/:id',
      meta: { lang: 'en-GB', title: 'Post', description: 'One post of the journal' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Post' }],
    },
  ],
} as const

/** "Field notes 01" … "Field notes 40": zero-padded, so no title contains another. */
const postTitle = (n: number): string => `Field notes ${String(n).padStart(2, '0')}`

const FORTY_POSTS = Array.from(
  { length: 40 },
  (_, i) =>
    `INSERT INTO posts (id, title, author) VALUES (${i + 1}, '${postTitle(i + 1)}', '${
      i % 2 === 0 ? 'Camille Roux' : 'Yanis Morel'
    }')`
)

const LIVE_POSTS = 'SELECT count(*) AS n FROM posts WHERE deleted_at IS NULL'

/** A read of a table's records list — not of one record. */
const RECORDS_READ = /^\/api\/tables\/[^/]+\/records\/?$/

/** The answer to a record write the page sent: any method but GET, on a table's routes. */
const isRecordWrite = (response: Response): boolean =>
  response.request().method() !== 'GET' && response.url().includes('/api/tables/')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-WRITE-LIMIT: Write rate limit', () => {
  test(
    'APP-PAGES-DATATABLE-WRITE-LIMIT-001: deleting five selected rows sends one write request and removes all five',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the florist's order book with six orders
      await startServerWithSchema(orderBookApp('en-GB'))
      await executeQuery(SIX_ORDERS)
      await page.goto('/orders')
      await waitForIslandReady(page)

      // AND: every record write the page sends is counted
      const writes: string[] = []
      page.on('request', (request) => {
        if (request.method() !== 'GET' && request.url().includes('/api/tables/')) {
          writes.push(`${request.method()} ${new URL(request.url()).pathname}`)
        }
      })

      // WHEN: the florist selects five orders, deletes them, and answers the question it asks
      await select(page, [
        'Maison Verlaine',
        'Atelier Roux',
        'Café des Arts',
        'Hôtel Lumen',
        'Brasserie Orme',
      ])
      const answer = await askBulkDelete(page, 'Delete selected', 'Delete 5 records?')
      const answered = page.waitForResponse(isRecordWrite)
      await answer.click()

      // THEN: the five rows leave the grid, and only the sixth stays
      await expect(page.locator('tbody')).not.toContainText('Maison Verlaine')
      await expect(page.locator('tbody')).toContainText('Cabinet Martin')

      // AND: once the write is answered, the five are gone from the store. The
      // rows leave the grid before the answer, so the store is read after it,
      // once: an answer that came before its write was stored would fail here.
      expect((await answered).ok()).toBe(true)
      expect(Number((await executeQuery(LIVE_ORDERS)).rows[0]?.n)).toBe(1)

      // AND: it cost one write, not five
      expect(writes).toHaveLength(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-WRITE-LIMIT-002: a bulk delete refused because the writes were too many shows a toast saying how long to wait, keeps every row, and leaves the grid usable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order book, and a florist whose write budget is spent
      await startServerWithSchema(orderBookApp('en-GB'), {
        rateLimitWindowSeconds: 60,
        env: WRITE_BUDGET_ENV,
      })
      await executeQuery(SIX_ORDERS)
      await page.goto('/orders')
      await waitForIslandReady(page)
      const retryAfter = await spendWriteBudget(page.request, 'orders')

      // WHEN: she selects two orders, deletes them, and answers the question
      await select(page, ['Maison Verlaine', 'Atelier Roux'])
      await (await askBulkDelete(page, 'Delete selected', 'Delete 2 records?')).click()

      // THEN: a toast says the requests were too many and how many seconds to wait
      await expectRateLimitToast(page, { retryAfter })
      await expectNoRawJson(page)

      // AND: no order was deleted, and every row is still in the grid
      expect(Number((await executeQuery(LIVE_ORDERS)).rows[0]?.n)).toBe(6)
      await expect(orderRows(page)).toHaveCount(6)

      // AND: the grid still works: another row can be selected, and the bulk
      // button is still offered for the selection
      await select(page, ['Café des Arts'])
      await expect(
        page.locator('tbody tr', { hasText: 'Café des Arts' }).locator('input[type="checkbox"]')
      ).toBeChecked()
      await expect(page.getByRole('button', { name: 'Delete selected' })).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-DATATABLE-WRITE-LIMIT-003: a row delete refused because the writes were too many shows the same toast and keeps the row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order book, and a florist whose write budget is spent
      await startServerWithSchema(orderBookApp('en-GB'), {
        rateLimitWindowSeconds: 60,
        env: WRITE_BUDGET_ENV,
      })
      await executeQuery(SIX_ORDERS)
      await page.goto('/orders')
      await waitForIslandReady(page)
      const retryAfter = await spendWriteBudget(page.request, 'orders')

      // WHEN: she removes Hôtel Lumen's order from its row
      await page
        .locator('tbody tr', { hasText: 'Hôtel Lumen' })
        .getByRole('button', { name: 'Remove' })
        .click()

      // THEN: the toast says how long to wait, and the row stays where it was
      await expectRateLimitToast(page, { retryAfter })
      await expect(page.locator('tbody tr', { hasText: 'Hôtel Lumen' })).toBeVisible()
      const kept = await executeQuery('SELECT deleted_at FROM orders WHERE id = 4')
      expect(kept.rows[0]?.deleted_at ?? null).toBeNull()
      await expectNoRawJson(page)
    }
  )

  test(
    'APP-PAGES-DATATABLE-WRITE-LIMIT-004: on a French page, the toast of a delete refused because the writes were too many is in French',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the order book in French, and a florist whose write budget is spent
      await startServerWithSchema(orderBookApp('fr-FR'), {
        rateLimitWindowSeconds: 60,
        env: WRITE_BUDGET_ENV,
      })
      await executeQuery(SIX_ORDERS)
      await page.goto('/orders')
      await waitForIslandReady(page)
      const retryAfter = await spendWriteBudget(page.request, 'orders')

      // WHEN: she deletes the selected orders
      await select(page, ['Brasserie Orme'])
      await (
        await askBulkDelete(page, 'Supprimer la sélection', 'Supprimer 1 enregistrement(s) ?')
      ).click()

      // THEN: the toast says, in French, that the requests were too many and how long to wait
      await expectRateLimitToast(page, { retryAfter, language: 'fr' })
      await expect(page.locator('tbody tr', { hasText: 'Brasserie Orme' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-WRITE-LIMIT-005: an editor deleting twenty rows one after another through their confirmed row action is never refused, sees each row leave, and the grid re-reads its records a handful of times rather than once per delete',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a journal of forty posts, shown 25 a page,
      // each row opening its post on a click and carrying a
      // confirmed Delete — and an editor signed in. Signed-in reads are capped
      // low here (RATE_LIMIT_READS=15), so a grid that re-read its records after
      // every delete would be refused long before the twentieth
      await startServerWithSchema(journalApp, {
        rateLimitWindowSeconds: 60,
        env: { RATE_LIMIT_READS: '15' },
      })
      await executeQuery(FORTY_POSTS)
      await createAuthenticatedMember({
        email: 'camille.roux@journal.example',
        name: 'Camille Roux',
      })
      await page.goto('/posts')
      await waitForIslandReady(page)
      await expect(page.locator('tbody tr')).toHaveCount(25)

      // AND: every records read and every refusal from here on is counted
      const reads: string[] = []
      const refused: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'GET' && RECORDS_READ.test(new URL(request.url()).pathname)) {
          reads.push(request.url())
        }
      })
      page.on('response', (response) => {
        if (response.status() === 429) refused.push(response.url())
      })

      // WHEN: she deletes the first twenty posts one after another, confirming
      // each in its dialog as soon as it opens
      for (let n = 1; n <= 20; n++) {
        const row = page.locator('tbody tr', { hasText: postTitle(n) })
        await row.getByRole('button', { name: 'Delete' }).click()
        const dialog = page.getByRole('alertdialog', { name: DELETE_PROMPT })
        await dialog.getByRole('button', { name: 'Delete', exact: true }).click()

        // THEN: the row leaves the grid at once, without waiting for a re-read
        await expect(row).toHaveCount(0)
      }

      // THEN: the twenty posts are deleted, and the twenty others remain
      await expect.poll(async () => Number((await executeQuery(LIVE_POSTS)).rows[0]?.n)).toBe(20)

      // AND: once the burst settles the grid reconciles with the server — at
      // least one re-read — and shows the twenty posts left
      await expect.poll(() => reads.length).toBeGreaterThanOrEqual(1)
      await expect(page.locator('tbody tr')).toHaveCount(20)
      await expect(page.locator('tbody')).toContainText(postTitle(21))

      // AND: it re-read its records a handful of times, not once per delete
      expect(reads.length).toBeLessThanOrEqual(3)

      // AND: nothing was refused, no raw answer reached the page, no toast
      // speaks of too many requests, and no delete opened a post: she is still
      // on the list
      expect(refused).toEqual([])
      await expectNoRawJson(page)
      await expect(toastMessages(page).filter({ hasText: /too many requests/i })).toHaveCount(0)
      await expect(page).toHaveURL(/\/posts$/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-WRITE-LIMIT-REGRESSION: a florist clears five orders in one request',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await startServerWithSchema(orderBookApp('en-GB'))
      await executeQuery(SIX_ORDERS)
      await page.goto('/orders')
      await waitForIslandReady(page)

      await test.step('APP-PAGES-DATATABLE-WRITE-LIMIT-001: five rows, one write', async () => {
        const writes: string[] = []
        page.on('request', (request) => {
          if (request.method() !== 'GET' && request.url().includes('/api/tables/')) {
            writes.push(request.url())
          }
        })
        await select(page, [
          'Maison Verlaine',
          'Atelier Roux',
          'Café des Arts',
          'Hôtel Lumen',
          'Brasserie Orme',
        ])
        const answer = await askBulkDelete(page, 'Delete selected', 'Delete 5 records?')
        const answered = page.waitForResponse(isRecordWrite)
        await answer.click()
        await expect(page.locator('tbody')).not.toContainText('Maison Verlaine')
        // The rows leave the grid before the answer: the store is read once, after it.
        expect((await answered).ok()).toBe(true)
        expect(Number((await executeQuery(LIVE_ORDERS)).rows[0]?.n)).toBe(1)
        expect(writes).toHaveLength(1)
      })

      // ── Story: a florist past her write budget is told to wait, in her language, and loses no
      // order, and an editor clears twenty posts one by one without a refusal
      {
        await startServerWithSchema(orderBookApp('en-GB'), {
          rateLimitWindowSeconds: 60,
          env: WRITE_BUDGET_ENV,
          freshDatabase: true,
        })
        await executeQuery(SIX_ORDERS)
        await page.goto('/orders')
        await waitForIslandReady(page)
        const retryAfter = await spendWriteBudget(page.request, 'orders')

        await test.step('APP-PAGES-DATATABLE-WRITE-LIMIT-002: a refused bulk delete is told and the grid works', async () => {
          await select(page, ['Maison Verlaine', 'Atelier Roux'])
          await (await askBulkDelete(page, 'Delete selected', 'Delete 2 records?')).click()
          await expectRateLimitToast(page, { retryAfter })
          await expect(orderRows(page)).toHaveCount(6)
        })

        await test.step('APP-PAGES-DATATABLE-WRITE-LIMIT-003: a refused row delete is told and the row stays', async () => {
          await page
            .locator('tbody tr', { hasText: 'Hôtel Lumen' })
            .getByRole('button', { name: 'Remove' })
            .click()
          await expect(page.locator('tbody tr', { hasText: 'Hôtel Lumen' })).toBeVisible()
          expect(Number((await executeQuery(LIVE_ORDERS)).rows[0]?.n)).toBe(6)
        })

        await test.step('APP-PAGES-DATATABLE-WRITE-LIMIT-004: the French grid says it in French', async () => {
          await startServerWithSchema(orderBookApp('fr-FR'), {
            rateLimitWindowSeconds: 60,
            env: WRITE_BUDGET_ENV,
          })
          await page.goto('/orders')
          await waitForIslandReady(page)
          const frenchRetryAfter = await spendWriteBudget(page.request, 'orders')
          await select(page, ['Brasserie Orme'])
          await (
            await askBulkDelete(page, 'Supprimer la sélection', 'Supprimer 1 enregistrement(s) ?')
          ).click()
          await expectRateLimitToast(page, { retryAfter: frenchRetryAfter, language: 'fr' })
        })

        await test.step('APP-PAGES-DATATABLE-WRITE-LIMIT-005: twenty row deletes, no refusal, few re-reads', async () => {
          await startServerWithSchema(journalApp, {
            rateLimitWindowSeconds: 60,
            env: { RATE_LIMIT_READS: '15' },
            freshDatabase: true,
          })
          await executeQuery(FORTY_POSTS)
          await createAuthenticatedMember({
            email: 'camille.roux@journal.example',
            name: 'Camille Roux',
          })
          await page.goto('/posts')
          await waitForIslandReady(page)
          await expect(page.locator('tbody tr')).toHaveCount(25)
          const reads: string[] = []
          const refused: string[] = []
          page.on('request', (request) => {
            if (request.method() === 'GET' && RECORDS_READ.test(new URL(request.url()).pathname)) {
              reads.push(request.url())
            }
          })
          page.on('response', (response) => {
            if (response.status() === 429) refused.push(response.url())
          })
          for (let n = 1; n <= 20; n++) {
            const row = page.locator('tbody tr', { hasText: postTitle(n) })
            await row.getByRole('button', { name: 'Delete' }).click()
            await page
              .getByRole('alertdialog', { name: DELETE_PROMPT })
              .getByRole('button', { name: 'Delete', exact: true })
              .click()
            await expect(row).toHaveCount(0)
          }
          await expect.poll(() => reads.length).toBeGreaterThanOrEqual(1)
          await expect(page.locator('tbody tr')).toHaveCount(20)
          expect(reads.length).toBeLessThanOrEqual(3)
          expect(refused).toEqual([])
          await expect(page).toHaveURL(/\/posts$/)
        })
      }
    }
  )
})
