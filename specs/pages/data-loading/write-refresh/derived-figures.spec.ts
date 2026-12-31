/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  countDocumentLoads,
  expectWriteSent,
  holdWrite,
  isBatchedRead,
  recordRequests,
  silenceLiveConnection,
  tablesInBatch,
} from './_write-refresh'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the write-refresh contract in the browser, derived figures:
 * counts, sums, charts, badges, rollups and webhook-fed figures never change
 * before the answer, then are read again together, once, and only those the
 * write concerns.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/write-refresh/derived-figures.md
 *   → US-PAGES-DATA-LOADING-WRITE-REFRESH-DERIVED-FIGURES
 * Decision: DEC-1667 (and the receipt and read set of DEC-1665)
 *
 * "Never optimistic" is asserted while the write is HELD; "read again after the
 * answer" counts the requests sent from the release on (`_write-refresh.ts`).
 *
 * Boots: the pipeline dashboard alone, for every criterion and the regression.
 */

// ─── The pipeline dashboard ─────────────────────────────────────────────────

/**
 * A small agency's pipeline. Companies roll up the amount of their deals; notes
 * are unrelated to deals. Two webhooks feed figures: `deal-board` reads the
 * deals (its answer names them as its read set), `office-weather` reads no
 * table of the app (its answer names nothing).
 */
const PIPELINE_APP = {
  name: 'pipeline-derived',
  tables: [
    {
      id: 1,
      name: 'companies',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'deals',
          type: 'relationship',
          relatedTable: 'deals',
          relationType: 'one-to-many',
        },
        {
          id: 3,
          name: 'open_total',
          type: 'rollup',
          relationshipField: 'deals',
          relatedField: 'amount',
          aggregation: 'SUM',
        },
      ],
    },
    {
      id: 2,
      name: 'deals',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'stage', type: 'single-select', options: ['Lead', 'Won'], default: 'Lead' },
        { id: 3, name: 'amount', type: 'integer' },
        {
          id: 4,
          name: 'company',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
        },
      ],
    },
    {
      id: 3,
      name: 'notes',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [{ id: 1, name: 'body', type: 'single-line-text', required: true }],
    },
  ],
  automations: [
    {
      name: 'deal-board',
      trigger: { type: 'webhook', method: 'GET' },
      actions: [
        {
          name: 'readDeals',
          type: 'record',
          operator: 'list',
          props: { table: 'deals', limit: 50 },
        },
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { total: 2 } },
        },
      ],
    },
    {
      name: 'office-weather',
      trigger: { type: 'webhook', method: 'GET' },
      actions: [
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { total: 18 } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-GB', title: 'Pipeline', description: 'Deals and their figures' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Sales',
              items: [
                {
                  label: 'Deals',
                  href: '/pipeline',
                  badge: { endpoint: '/api/tables/deals/records', valuePath: 'pagination.total' },
                },
              ],
            },
          ],
        },
        {
          type: 'table',
          props: { 'data-testid': 'deals-grid' },
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' }] },
          columns: [
            { field: 'name', label: 'Deal', editable: true },
            { field: 'amount', label: 'Amount', editable: true },
            {
              type: 'actions',
              actions: [
                {
                  label: 'Delete',
                  variant: 'destructive',
                  action: { type: 'crud', operation: 'delete', table: 'deals' },
                },
              ],
            },
          ],
        },
        {
          type: 'table',
          props: { 'data-testid': 'notes-grid' },
          dataSource: { table: 'notes' },
          columns: [{ field: 'body', label: 'Note', editable: true }],
        },
        {
          type: 'kpi',
          label: 'Pipeline',
          props: { 'data-testid': 'pipeline-total' },
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'sum', field: 'amount' },
        },
        {
          type: 'chart',
          chartType: 'bar',
          props: { 'data-testid': 'by-stage' },
          dataSource: { table: 'deals' },
          chartAggregate: { function: 'sum', field: 'amount', groupBy: 'stage' },
        },
        {
          type: 'kpi',
          label: 'Notes',
          props: { 'data-testid': 'note-count' },
          dataSource: { table: 'notes' },
          kpiAggregate: { function: 'count' },
        },
        {
          type: 'list',
          props: { 'data-testid': 'companies' },
          dataSource: { table: 'companies', sort: [{ field: 'name', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.name', subtitle: '$record.open_total' } },
        },
        {
          type: 'kpi',
          label: 'Deals seen by the board',
          props: { 'data-testid': 'deal-board' },
          dataSource: {
            system: { endpoint: '/api/automations/deal-board/webhook', valuePath: 'total' },
          },
        },
        {
          type: 'kpi',
          label: 'Office temperature',
          props: { 'data-testid': 'office-weather' },
          dataSource: {
            system: { endpoint: '/api/automations/office-weather/webhook', valuePath: 'total' },
          },
        },
      ],
    },
  ],
} as const

/** Empty the pipeline and seed it again, so every criterion starts from the same figures. */
async function resetPipeline(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery('DELETE FROM deals')
  await executeQuery('DELETE FROM companies')
  await executeQuery('DELETE FROM notes')
  await executeQuery(
    "INSERT INTO companies (id, name) VALUES (101, 'Atelier Morel'), (102, 'Brasserie Caron')"
  )
  await executeQuery(
    `INSERT INTO deals (id, name, stage, amount, company) VALUES
      (201, 'Workshop fit-out', 'Lead', 2000, 101),
      (202, 'Bar counter', 'Won', 5000, 102)`
  )
  await executeQuery("INSERT INTO notes (id, body) VALUES (301, 'Call Caron on Friday')")
}

// ─── Locators and gestures ──────────────────────────────────────────────────

const figure = (page: Page, testId: string): Locator =>
  page.getByTestId(testId).locator('[data-role="kpi-value"]')
const badge = (page: Page): Locator => page.locator('[data-island="sidebar-badge"]')
const companies = (page: Page): Locator => page.getByTestId('companies')

/** A thousands figure however the locale groups it: 7000, 7,000, 7 000. */
const thousands = (n: number): RegExp => new RegExp(`^\\s*${String(n)}\\D?000\\s*$`)

const dealRow = (page: Page, name: string): Locator =>
  page.getByTestId('deals-grid').locator('tr[data-slot="table-row"]').filter({ hasText: name })

/** A GET of one webhook, the way a figure bound to it reads. */
const webhookRead = (name: string) => (request: { method: () => string; url: () => string }) =>
  request.method() === 'GET' &&
  new URL(request.url()).pathname === `/api/automations/${name}/webhook`

/** Open the dashboard and wait for every figure to have drawn the seeded state. */
async function openPipeline(page: Page): Promise<void> {
  await page.goto('/pipeline')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(figure(page, 'pipeline-total')).toHaveText(thousands(7))
  await expect(figure(page, 'note-count')).toHaveText('1')
  await expect(figure(page, 'deal-board')).toHaveText('2')
  await expect(figure(page, 'office-weather')).toHaveText('18')
  await expect(badge(page)).toHaveText('2')
  await expect(companies(page).getByText(thousands(2))).toBeVisible()
  await expect(page.getByTestId('by-stage').locator('svg')).toBeVisible()
}

/** Set the workshop fit-out's amount in the grid and commit it. */
async function editWorkshopAmount(page: Page, amount: string): Promise<void> {
  const cell = dealRow(page, 'Workshop fit-out').locator('td[data-field="amount"]')
  await cell.dblclick()
  const editor = cell.locator('input')
  await expect(editor).toBeVisible()
  await editor.fill(amount)
  await editor.press('Enter')
}

/** Add a note through the notes grid's new row. */
async function addNote(page: Page, body: string): Promise<void> {
  const notes = page.getByTestId('notes-grid')
  await notes
    .locator('tr[data-add-row]')
    .getByRole('button', { name: /new (row|record)/i })
    .click()
  const input = notes.locator('tr[data-add-row] td[data-field="body"] input')
  await input.fill(body)
  await input.press('Enter')
}

const DEAL_WRITE = /\/api\/tables\/deals\/records\/\d+$/

interface Pipeline {
  readonly page: Page
  readonly executeQuery: ExecuteQueryFn
}

// ─── Criteria ───────────────────────────────────────────────────────────────

async function expectFiguresReadAgainTogetherAfterTheAnswer({
  page,
  executeQuery,
}: Pipeline): Promise<void> {
  await resetPipeline(executeQuery)
  await openPipeline(page)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, DEAL_WRITE, 'PATCH')
  const batches = recordRequests(page, isBatchedRead)

  await editWorkshopAmount(page, '3500')
  await expectWriteSent(held)

  // While the save is held: the figures are not guessed in the browser
  await expect(figure(page, 'pipeline-total')).toHaveText(thousands(7))
  expect(batches.all(), 'a figure was read again before the answer').toHaveLength(0)

  held.release()
  await expect(figure(page, 'pipeline-total')).toHaveText(/^\s*8\D?500\s*$/)
  // One batched read carried the total and the chart, both over deals
  await expect.poll(() => batches.all().length).toBe(1)
  const asked = tablesInBatch(batches.all()[0]!)
  expect(asked.filter((table) => table === 'deals').length).toBeGreaterThanOrEqual(2)
  expect(documents.loads(), 'a document was loaded after the edit').toBe(0)
}

async function expectBadgeCountsTheCreatedDeal({ page, executeQuery }: Pipeline): Promise<void> {
  await resetPipeline(executeQuery)
  await openPipeline(page)
  const documents = countDocumentLoads(page)
  const grid = page.getByTestId('deals-grid')

  await grid
    .locator('tr[data-add-row]')
    .getByRole('button', { name: /new (row|record)/i })
    .click()
  const input = grid.locator('tr[data-add-row] td[data-field="name"] input')
  await input.fill('Shop window')
  await input.press('Enter')

  await expect(badge(page)).toHaveText('3')
  expect(documents.loads(), 'a document was loaded after the create').toBe(0)
}

async function expectUnconcernedFigureNotReadAgain({
  page,
  executeQuery,
}: Pipeline): Promise<void> {
  await resetPipeline(executeQuery)
  await openPipeline(page)
  const batches = recordRequests(page, isBatchedRead)
  const noteReads = recordRequests(
    page,
    (request) =>
      request.method() === 'GET' && new URL(request.url()).pathname.startsWith('/api/tables/notes/')
  )

  await editWorkshopAmount(page, '2600')
  // Positive control: the figures the write concerns were read again
  await expect(figure(page, 'pipeline-total')).toHaveText(/^\s*7\D?600\s*$/)
  await expect.poll(() => batches.all().length).toBe(1)

  // The count of notes was not among them, nor read on its own
  expect(batches.all().flatMap(tablesInBatch)).not.toContain('notes')
  expect(noteReads.all()).toHaveLength(0)
  await expect(figure(page, 'note-count')).toHaveText('1')
}

async function expectRollupListShowsTheNewTotal({ page, executeQuery }: Pipeline): Promise<void> {
  await resetPipeline(executeQuery)
  await openPipeline(page)

  await editWorkshopAmount(page, '4000')

  // Atelier Morel's total rolls up the workshop fit-out: 2000 becomes 4000
  await expect(companies(page).getByText(thousands(4))).toBeVisible()
  await expect(companies(page).getByText(thousands(2))).toHaveCount(0)
}

async function expectWebhookFigureFollowsItsReadSet({
  page,
  executeQuery,
}: Pipeline): Promise<void> {
  await resetPipeline(executeQuery)
  await openPipeline(page)
  const boardReads = recordRequests(page, webhookRead('deal-board'))

  await editWorkshopAmount(page, '2100')
  await expect(figure(page, 'pipeline-total')).toHaveText(/^\s*7\D?100\s*$/)
  // The board read the deals, so it is read again
  await expect.poll(() => boardReads.all().length).toBe(1)

  await addNote(page, 'Send the quote to Morel')
  await expect(figure(page, 'note-count')).toHaveText('2')
  // A note is none of its business: still one read
  expect(boardReads.all()).toHaveLength(1)
}

async function expectUnknownReadSetFollowsAnyWrite({
  page,
  executeQuery,
}: Pipeline): Promise<void> {
  await resetPipeline(executeQuery)
  await openPipeline(page)
  const weatherReads = recordRequests(page, webhookRead('office-weather'))

  await addNote(page, 'Order more oak')
  // Positive control: the note's own figure caught up
  await expect(figure(page, 'note-count')).toHaveText('2')
  // A figure whose answer said nothing of what it read is read again after any write
  await expect.poll(() => weatherReads.all().length).toBe(1)
}

async function expectFiguresFollowADeleteAfterTheAnswer({
  page,
  executeQuery,
}: Pipeline): Promise<void> {
  await resetPipeline(executeQuery)
  await openPipeline(page)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, DEAL_WRITE, 'DELETE')
  const batches = recordRequests(page, isBatchedRead)

  await dealRow(page, 'Workshop fit-out').getByRole('button', { name: 'Delete' }).click()
  await expectWriteSent(held)

  // While the delete is held: the row has left the grid (positive control), but
  // the total is not guessed in the browser, and no figure was read yet
  await expect(dealRow(page, 'Workshop fit-out')).toHaveCount(0)
  await expect(figure(page, 'pipeline-total')).toHaveText(thousands(7))
  expect(batches.all(), 'a figure was read again before the answer').toHaveLength(0)

  held.release()
  // Bar counter alone is left: 5,000
  await expect(figure(page, 'pipeline-total')).toHaveText(thousands(5))
  // One batched read carried the figures over deals, and no second one followed
  await expect.poll(() => batches.all().length).toBe(1)
  expect(tablesInBatch(batches.all()[0]!)).toContain('deals')
  await expect(badge(page)).toHaveText('1')
  expect(batches.all(), 'the figures were read again more than once').toHaveLength(1)
  expect(documents.loads(), 'a document was loaded after the delete').toBe(0)
}

// ─── A comment count beside its thread ───────────────────────

/**
 * A corner shop's order page: the count of the order's comments above the
 * order's thread. The write is a comment posted or deleted in that thread; the
 * element it concerns is the count of the same record, which must follow it
 * once the server has answered, with no document loaded.
 */
const COMMENTED_ORDER_APP = {
  name: 'corner-shop-comments',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'authenticated', comment: 'authenticated' },
    },
  ],
  pages: [
    {
      name: 'order',
      path: '/order',
      components: [
        { type: 'text', element: 'h1', content: 'Order 1043' },
        { type: 'comments', display: 'count', table: 'orders', recordId: '1' },
        { type: 'comments', table: 'orders', recordId: '1' },
      ],
    },
  ],
} as const

/** The comments of order 1043, the only record of the page. */
const ORDER_COMMENTS_WRITE = /\/api\/tables\/orders\/records\/1\/comments(\/[^/?]+)?(\?|$)/

interface CommentedOrder {
  readonly page: Page
  readonly request: {
    post: (url: string, init: { data: unknown }) => Promise<{ ok: () => boolean }>
  }
}

/** Order 1043 with three comments by the signed-in reader, opened, its count at 3. */
async function openOrderWithThreeComments({ page, request }: CommentedOrder): Promise<Locator> {
  await request.post('/api/tables/orders/records', { data: { title: 'Order 1043' } })
  for (const content of [
    'Customer asked for gift wrapping.',
    'Gift wrap added, no charge.',
    'Shipped with Colissimo on Monday.',
  ]) {
    expect(
      (await request.post('/api/tables/orders/records/1/comments', { data: { content } })).ok()
    ).toBe(true)
  }
  await page.goto('/order')
  const count = page.locator('[data-component="comment-count"]').first()
  // Positive control: the count read the order's three comments
  await expect(count).toHaveText('3 comments')
  await expect(page.getByText('Shipped with Colissimo on Monday.')).toBeVisible()
  return count
}

async function expectCommentCountFollowsAPostInTheThread(order: CommentedOrder): Promise<void> {
  const { page } = order
  const count = await openOrderWithThreeComments(order)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_COMMENTS_WRITE, 'POST')

  // WHEN: the reader posts a fourth comment in the thread on the same page
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Delivered on Wednesday.')
  await page.getByRole('button', { name: 'Submit comment' }).click()
  await expectWriteSent(held)

  // While the post is unanswered, the count is not guessed in the browser
  await expect(count).toHaveText('3 comments')

  held.release()
  // THEN: the comment is in the thread (positive control) and the count reads 4
  await expect(page.getByText('Delivered on Wednesday.')).toBeVisible()
  await expect(count).toHaveText('4 comments')
  expect(documents.loads(), 'a document was loaded after the post').toBe(0)
}

async function expectCommentCountFollowsADeleteInTheThread(order: CommentedOrder): Promise<void> {
  const { page } = order
  const count = await openOrderWithThreeComments(order)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_COMMENTS_WRITE, 'DELETE')

  // WHEN: the reader deletes her comment about the gift wrap in the thread
  const giftWrap = page.locator('[data-testid="comment"]', {
    hasText: 'Gift wrap added, no charge.',
  })
  await giftWrap.getByRole('button', { name: /delete/i }).click()
  await page.getByRole('button', { name: /confirm|yes/i }).click()
  await expectWriteSent(held)

  // While the delete is unanswered, the count is not guessed in the browser
  await expect(count).toHaveText('3 comments')

  held.release()
  // THEN: the comment has left the thread (positive control) and the count reads 2
  await expect(page.getByText('Gift wrap added, no charge.')).toHaveCount(0)
  await expect(count).toHaveText('2 comments')
  expect(documents.loads(), 'a document was loaded after the delete').toBe(0)
}

/**
 * A GET under order 1043's comments, whoever on the page asks for it: the
 * comments list, and any read of its own a count might send (its count read
 * included). The thread reads its own window this way; a count never does: it
 * reads its figure in the page's batch (DEC-1827 points 1 and 2).
 */
const isOrderCommentsReadOfItsOwn = (request: Request): boolean =>
  request.method() === 'GET' && ORDER_COMMENTS_WRITE.test(new URL(request.url()).pathname)

/** The order page with a second count of the same order, in its summary line. */
const TWO_COUNTS_ORDER_APP = {
  ...COMMENTED_ORDER_APP,
  pages: [
    {
      ...COMMENTED_ORDER_APP.pages[0],
      components: [
        { type: 'comments', display: 'count', table: 'orders', recordId: '1' },
        ...COMMENTED_ORDER_APP.pages[0].components,
      ],
    },
  ],
} as const

/**
 * Two counts of order 1043 and its thread; a post in the thread, answered:
 * both counts read the new total, and they ask for it at most once, together,
 * in one batched read, never by a read of the comments list of their own.
 */
async function expectCountsFollowAPostInOneRead(order: CommentedOrder): Promise<void> {
  const { page } = order
  await openOrderWithThreeComments(order)
  // The innermost marker of each count (the drawn counter wraps its island)
  const counts = page.locator(
    '[data-component="comment-count"]:not(:has([data-component="comment-count"]))'
  )
  await expect(counts).toHaveCount(2)
  await expect(counts.nth(1)).toHaveText('3 comments')
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_COMMENTS_WRITE, 'POST')

  // WHEN: the reader posts a fourth comment in the thread, and it is answered
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Delivered on Wednesday.')
  await page.getByRole('button', { name: 'Submit comment' }).click()
  await expectWriteSent(held)
  const ownReads = recordRequests(page, isOrderCommentsReadOfItsOwn)
  const batches = recordRequests(page, isBatchedRead)
  held.release()

  // THEN: the comment is in the thread (positive control) and both counts read 4
  await expect(page.getByText('Delivered on Wednesday.')).toBeVisible()
  await expect(counts.nth(0)).toHaveText('4 comments')
  await expect(counts.nth(1)).toHaveText('4 comments')

  // AND: after the answer the comments were read by a GET at most once (the
  // thread's own window); the counts took their figure from the answer or from
  // at most one batched read, shared by both. Counted once every figure shows,
  // so the last read is in.
  await expect(page.getByText('Delivered on Wednesday.')).toBeVisible()
  expect(ownReads.all().length, 'a count read the comments of its own').toBeLessThanOrEqual(1)
  expect(
    batches.all().length,
    'the counts asked for their figure more than once'
  ).toBeLessThanOrEqual(1)
  expect(documents.loads(), 'a document was loaded after the post').toBe(0)
}

/**
 * Two counts of order 1043 and its thread, the page's live connection silenced
 * so no change event reaches it. While the reader's post is held, a fourth
 * comment is written at another desk; once her post is answered, both counts
 * read FIVE: the figure is the server's, which alone knows of the other desk's
 * comment, never her page's four plus one (DEC-1827 point 3, DL1.2).
 */
async function expectCountsReadTheServersFigure(order: CommentedOrder): Promise<void> {
  const { page, request } = order
  const live = await silenceLiveConnection(page)
  await openOrderWithThreeComments(order)
  // Positive control: the page reached for its connection, so the silence is real
  expect(live.opened(), 'the page opened no live connection').toBeGreaterThan(0)
  const counts = page.locator(
    '[data-component="comment-count"]:not(:has([data-component="comment-count"]))'
  )
  await expect(counts).toHaveCount(2)
  const documents = countDocumentLoads(page)
  const held = await holdWrite(page, ORDER_COMMENTS_WRITE, 'POST')

  // WHEN: the reader posts in the thread; while her post is unanswered, a
  // comment is written on the same order at another desk
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Delivered on Wednesday.')
  await page.getByRole('button', { name: 'Submit comment' }).click()
  await expectWriteSent(held)
  expect(
    (
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Customer called: leave it with the neighbour.' },
      })
    ).ok()
  ).toBe(true)
  // No change event reaches the page: both counts still read 3
  await expect(counts.nth(0)).toHaveText('3 comments')
  await expect(counts.nth(1)).toHaveText('3 comments')
  held.release()

  // THEN: her comment is in the thread (positive control), and both counts
  // read the server's five, not four
  await expect(page.getByText('Delivered on Wednesday.')).toBeVisible()
  await expect(counts.nth(0)).toHaveText('5 comments')
  await expect(counts.nth(1)).toHaveText('5 comments')
  expect(documents.loads(), 'a document was loaded after the post').toBe(0)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-WRITE-REFRESH-DERIVED-FIGURES: Counts, charts and badges show a write once the server has answered', () => {
  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-001: a total and a chart over deals keep their figures while an amount edit is unanswered, then the total shows the new figure after the answer, both read again in one batched read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline dashboard, its total at 7,000
      await startServerWithSchema(PIPELINE_APP)
      // WHEN: a deal's amount is edited while the save is held, then released
      // THEN: the total is unchanged while held, then 8,500, read with the chart in one batch
      await expectFiguresReadAgainTogetherAfterTheAnswer({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-002: a sidebar badge counting deals shows the new count after a deal is created from the page, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline dashboard, its Deals badge at 2
      await startServerWithSchema(PIPELINE_APP)
      // WHEN: a deal is created in the grid's new row
      // THEN: the badge reads 3, and no document was loaded
      await expectBadgeCountsTheCreatedDeal({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-003: a count of notes is not read again after a deal is edited',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline dashboard, with a count of notes
      await startServerWithSchema(PIPELINE_APP)
      // WHEN: a deal's amount is edited
      // THEN: the figures over deals are read again, the count of notes is not
      await expectUnconcernedFigureNotReadAgain({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-004: a list of companies showing the total of their deals shows the new total after a deal amount is edited',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the companies list, Atelier Morel's deals totalling 2,000
      await startServerWithSchema(PIPELINE_APP)
      // WHEN: its workshop fit-out is set to 4,000 in the deals grid
      // THEN: the list shows Atelier Morel at 4,000
      await expectRollupListShowsTheNewTotal({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-005: a figure fed by a webhook that reads deals is read again after a deal is edited, and not after a note is added',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a figure fed by the deal-board webhook, whose answer names deals as what it read
      await startServerWithSchema(PIPELINE_APP)
      // WHEN: a deal is edited, then a note is added
      // THEN: the webhook is called again once, after the deal, and not after the note
      await expectWebhookFigureFollowsItsReadSet({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-006: a figure fed by a webhook whose answer names nothing it read is read again after a note is added',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a figure fed by the office-weather webhook, which reads no table of the app
      await startServerWithSchema(PIPELINE_APP)
      // WHEN: a note is added
      // THEN: the webhook is called again
      await expectUnknownReadSetFollowsAnyWrite({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-007: deleting a deal keeps the total while the delete is unanswered, then shows the new total after the answer, the figures read again in exactly one batched read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the pipeline dashboard, its total at 7,000 over two deals
      await startServerWithSchema(PIPELINE_APP)
      // WHEN: the workshop fit-out (2,000) is deleted from the grid while the delete is held, then released
      // THEN: the total stays at 7,000 while held, then reads 5,000, the figures read in one batch
      await expectFiguresFollowADeleteAfterTheAnswer({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-008: a comment count beside its thread reads one more once a comment posted in the thread is answered, and not before, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an order page whose count reads 3 above the order's thread, and a signed-in reader
      await startServerWithSchema(COMMENTED_ORDER_APP)
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      // WHEN: she posts a comment in the thread, the post held, then released
      // THEN: the count stays at 3 while held, then reads 4, and no document was loaded
      await expectCommentCountFollowsAPostInTheThread({ page, request })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-009: a comment count beside its thread reads one fewer once a comment deleted in the thread is answered, and not before, with no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an order page whose count reads 3 above the order's thread, and its signed-in author
      await startServerWithSchema(COMMENTED_ORDER_APP)
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      // WHEN: she deletes one of her comments in the thread, the delete held, then released
      // THEN: the count stays at 3 while held, then reads 2, and no document was loaded
      await expectCommentCountFollowsADeleteInTheThread({ page, request })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-010: two counts of a record beside its thread both read one more once a comment posted in the thread is answered, from the answer or one batched read they share, and never by a comments read of their own',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an order page with two counts of the order, both at 3, above its thread
      await startServerWithSchema(TWO_COUNTS_ORDER_APP)
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      // WHEN: she posts a comment in the thread, held, then released
      // THEN: both counts read 4, the list read once (the thread's), no other read but one batch
      await expectCountsFollowAPostInOneRead({ page, request })
    }
  )

  // A guard: a count that adds one in the browser reads 4 here, where the server's figure is 5
  // (DEC-1827).
  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-011: two counts of a record beside its thread read the server figure once a comment posted in the thread is answered, a comment written at another desk meanwhile included, with no change event reaching the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an order page with two counts of the order, both at 3, above its
      // thread, its live connection silenced
      await startServerWithSchema(TWO_COUNTS_ORDER_APP)
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      // WHEN: she posts a comment, held; another desk writes one meanwhile; then released
      // THEN: both counts read 5, the server's figure, with no document loaded
      await expectCountsReadTheServersFigure({ page, request })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-DERIVED-REGRESSION: a pipeline dashboard, every figure that a write concerns is read again once, together, after the answer, and no other figure is read',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      await startServerWithSchema(PIPELINE_APP)
      const pipeline = { page, executeQuery }

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-001: figures are read again together after the answer', async () => {
        await expectFiguresReadAgainTogetherAfterTheAnswer(pipeline)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-002: the sidebar badge counts the created deal', async () => {
        await expectBadgeCountsTheCreatedDeal(pipeline)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-003: a figure the write does not concern is not read', async () => {
        await expectUnconcernedFigureNotReadAgain(pipeline)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-004: a rollup list shows the new total', async () => {
        await expectRollupListShowsTheNewTotal(pipeline)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-005: a webhook figure follows the tables it read', async () => {
        await expectWebhookFigureFollowsItsReadSet(pipeline)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-006: a webhook figure with no read set follows any write', async () => {
        await expectUnknownReadSetFollowsAnyWrite(pipeline)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-007: a delete keeps the total until the answer, then reads it in one batch', async () => {
        await expectFiguresFollowADeleteAfterTheAnswer(pipeline)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-008: a comment count follows a post in its thread after the answer', async () => {
        await startServerWithSchema(COMMENTED_ORDER_APP, { freshDatabase: true })
        await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
        await expectCommentCountFollowsAPostInTheThread({ page, request })
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-009: a comment count follows a delete in its thread after the answer', async () => {
        await startServerWithSchema(COMMENTED_ORDER_APP, { freshDatabase: true })
        await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
        await expectCommentCountFollowsADeleteInTheThread({ page, request })
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-010: two counts follow a post in one shared read, never a comments read of their own', async () => {
        await startServerWithSchema(TWO_COUNTS_ORDER_APP, { freshDatabase: true })
        await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
        await expectCountsFollowAPostInOneRead({ page, request })
      })

      await test.step('APP-PAGES-WRITE-REFRESH-DERIVED-011: two counts read the server figure after a post, a comment from another desk included', async () => {
        await startServerWithSchema(TWO_COUNTS_ORDER_APP, { freshDatabase: true })
        await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
        await expectCountsReadTheServersFigure({ page, request })
      })
    }
  )
})
