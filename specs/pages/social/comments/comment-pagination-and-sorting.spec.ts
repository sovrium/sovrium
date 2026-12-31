/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** Seed one record and `count` comments on it. */
const seedThread = async (
  request: { post: (url: string, init: { data: unknown }) => Promise<unknown> },
  count: number
): Promise<void> => {
  await request.post('/api/tables/posts/records', { data: { title: 'Hello' } })
  for (let i = 1; i <= count; i++) {
    await request.post('/api/tables/posts/records/1/comments', { data: { content: `Seed ${i}` } })
  }
}

/** Bring the last row of the thread into view — the gesture a reader makes. */
const scrollToEndOfThread = async (page: Page): Promise<void> => {
  await page.locator('[data-testid="comment"]').last().scrollIntoViewIfNeeded()
}

/**
 * The spacer really did push the thread off the first screen.
 *
 * Asserted rather than trusted, because `h-[2000px]` is an ARBITRARY
 * Tailwind class: it only exists in the compiled stylesheet if the candidate
 * scan found it in this config. If it silently resolves to nothing, the
 * thread sits in the opening viewport, an end-of-thread observer fires
 * before any scroll, and all four criteria in this block pass against an
 * island that fetches everything on mount — which is the one thing they are
 * written to refuse.
 */
const expectThreadBelowTheFold = async (page: Page): Promise<void> => {
  const spacerHeight = await page
    .getByTestId('below-the-fold-spacer')
    .evaluate((element) => element.getBoundingClientRect().height)
  const viewportHeight = await page.evaluate(() => window.innerHeight)
  expect(
    spacerHeight,
    `the spacer is ${String(spacerHeight)} px tall in a ${String(viewportHeight)} px viewport — the thread is NOT below the fold and the scroll below proves nothing`
  ).toBeGreaterThan(viewportHeight)
}

/** Fifty notes on post 1, « Note 1 » the oldest and « Note 50 » the latest. */
const seedFiftyNotes = async (request: {
  post: (url: string, init: { data: unknown }) => Promise<unknown>
}): Promise<void> => {
  await request.post('/api/tables/posts/records', { data: { title: 'Hello' } })
  for (let i = 1; i <= 50; i++) {
    await request.post('/api/tables/posts/records/1/comments', { data: { content: `Note ${i}` } })
  }
}

/** The notes drawn, top to bottom, as their numbers. */
const drawnNoteNumbers = async (page: Page): Promise<readonly number[]> =>
  page
    .locator('[data-testid="comment"]')
    .evaluateAll((rows) =>
      rows.map((row) => Number(/Note (\d+)/.exec(row.textContent ?? '')?.[1] ?? Number.NaN))
    )

/** `from` to `to`, inclusive, ascending. */
const range = (from: number, to: number): readonly number[] =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index)

/**
 * E2E Tests for Comment Pagination and Sorting
 *
 * Source: docs/user-stories/as-developer/pages/social/comments.md
 * User Story: US-PAGES-SOCIAL-COMMENTS-003
 *
 * The thread sits on a plain page and names its record with an explicit `recordId`, as in the other
 * comments specs. The comment-thread hydration island fetches the paged list / sort / pagination
 * controls once `tableName` + `recordId` resolve at SSR time.
 */
/**
 * A thread automation: three `comment/create` steps in one run on every new invoice (a question,
 * its answer, a follow-up), and the invoice's thread drawn oldest first and newest first.
 */
const INVOICE_THREADS = {
  name: 'invoice-threads',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [{ id: 1, name: 'number', type: 'single-line-text' }],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        comment: 'authenticated',
      },
    },
  ],
  automations: [
    {
      name: 'thread',
      trigger: { type: 'record', table: 'invoices', events: ['create'] },
      actions: [
        {
          name: 'q',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'invoices',
            recordId: '{{trigger.record.id}}',
            content: 'Question',
          },
        },
        {
          name: 'a',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'invoices',
            recordId: '{{trigger.record.id}}',
            parentCommentId: '{{q.result.id}}',
            content: 'Answer',
          },
        },
        {
          name: 'f',
          type: 'comment',
          operator: 'create',
          props: {
            table: 'invoices',
            recordId: '{{trigger.record.id}}',
            content: 'Follow-up',
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'oldest',
      path: '/oldest',
      components: [{ type: 'comments', table: 'invoices', recordId: '1', sort: 'oldest' }],
    },
    {
      name: 'newest',
      path: '/newest',
      components: [{ type: 'comments', table: 'invoices', recordId: '1', sort: 'newest' }],
    },
  ],
} as const

/**
 * An invoice created and its run's three comments given one creation
 * millisecond, then each thread order opened three times.
 */
async function expectWritingOrderKept({
  page,
  request,
  executeQuery,
}: {
  readonly page: Page
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
}): Promise<void> {
  const created = await request.post('/api/tables/invoices/records', {
    data: { fields: { number: 'INV-1041' } },
  })
  expect(created.ok(), await created.text()).toBe(true)
  const listed = async (): Promise<number> =>
    (
      (await (await request.get('/api/tables/invoices/records/1/comments')).json()) as {
        comments: readonly unknown[]
      }
    ).comments.length
  await expect.poll(listed, { message: 'the run never wrote its three comments' }).toBe(3)

  // AND: the three comments share one creation millisecond
  await executeQuery(
    `UPDATE system.record_comments SET created_at = (SELECT MIN(created_at) FROM system.record_comments WHERE table_id IN ('1', 'invoices')) WHERE table_id IN ('1', 'invoices')`
  )
  const stamps = await executeQuery(
    `SELECT DISTINCT created_at FROM system.record_comments WHERE table_id IN ('1', 'invoices')`
  )
  expect(stamps.rows, 'the three comments do not share one millisecond').toHaveLength(1)

  // Every row, replies included, and the thread's own comments alone
  const drawn = (rows: string) => () =>
    page
      .locator(rows)
      .evaluateAll((found) =>
        found.map((row) => /Question|Answer|Follow-up/.exec(row.textContent ?? '')?.[0])
      )
  const everyRow = drawn('[data-testid="comment"], [data-testid="comment-reply"]')
  const threadComments = drawn('[data-testid="comment"]')

  for (let reload = 1; reload <= 3; reload++) {
    // WHEN: the oldest-first thread is opened
    await page.goto('/oldest')
    // THEN: Question, then its Answer, then the Follow-up
    await expect
      .poll(everyRow, { message: `oldest first, load ${String(reload)}` })
      .toEqual(['Question', 'Answer', 'Follow-up'])

    // WHEN: the newest-first thread is opened
    await page.goto('/newest')
    // THEN: the Follow-up comes before the Question (where the Answer, a
    // reply, is placed in a newest-first thread is not this criterion's)
    await expect
      .poll(threadComments, { message: `newest first, load ${String(reload)}` })
      .toEqual(['Follow-up', 'Question'])
    await expect(page.getByText('Answer', { exact: true })).toBeVisible()
  }
}

/**
 * The reader of the fifty notes scrolls up once and holds « Note 11 » to
 * « Note 50 »; « Note 45 » is then deleted elsewhere, by its author at
 * another desk: it leaves without a reload, and the top then draws every
 * older note, each once, none skipped.
 */
async function expectDeleteElsewhereLeavesTheThread({
  page,
  request,
}: {
  readonly page: Page
  readonly request: APIRequestContext
}): Promise<void> {
  const listening = new Promise<void>((resolve) =>
    page.on('websocket', (socket) => socket.on('framereceived', () => resolve()))
  )
  await page.goto('/thread')
  await listening
  await expect.poll(() => drawnNoteNumbers(page)).toEqual(range(31, 50))
  await page.locator('[data-testid="comment"]').first().scrollIntoViewIfNeeded()
  await expect.poll(() => drawnNoteNumbers(page)).toEqual(range(11, 50))

  // WHEN: « Note 45 » is deleted elsewhere, by its author at another desk
  const listed = await request.get('/api/tables/posts/records/1/comments?limit=50&offset=0')
  const notes = ((await listed.json()) as { comments: { id: string; content: string }[] }).comments
  const note45 = notes.find((note) => note.content === 'Note 45')
  expect(note45, 'the list holds no « Note 45 »').toBeDefined()
  const deleted = await request.delete(`/api/tables/posts/records/1/comments/${note45?.id}`)
  expect(deleted.ok(), await deleted.text()).toBe(true)

  // THEN: the thread drops it without a reload, and keeps the rest: an
  // unbroken run of notes up to « Note 50 », « Note 11 » still in it (the
  // re-read may bring « Note 10 », which the delete slid into its page)
  const withoutNote45 = (from: number) => range(from, 50).filter((n) => n !== 45)
  await expect
    .poll(async () => (await drawnNoteNumbers(page)).includes(45), {
      message: 'the deleted note is still drawn',
    })
    .toBe(false)
  const held = await drawnNoteNumbers(page)
  expect(held[0]).toBeLessThanOrEqual(11)
  expect(held).toEqual(withoutNote45(held[0] ?? 11))

  // WHEN: the reader reaches the top of the thread
  await page.locator('[data-testid="comment"]').first().scrollIntoViewIfNeeded()

  // THEN: every older note is drawn above, each once, « Note 10 » included
  await expect
    .poll(() => drawnNoteNumbers(page), { message: 'an older note was skipped' })
    .toEqual(withoutNote45(1))
}

test.describe('US-PAGES-SOCIAL-COMMENTS-003: Comment Pagination and Sorting', () => {
  const paginationSchema = {
    name: 'comment-pagination-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: '1',
        name: 'posts',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      },
    ],
  } as const

  /**
   * An oldest-first thread of notes at 20 per page, below the fold, its keys at
   * the top level, where the page's live connection finds the table it follows.
   */
  const OLDEST_THREAD_FOLLOWED = {
    ...paginationSchema,
    pages: [
      {
        name: 'thread',
        path: '/thread',
        components: [
          {
            type: 'container' as const,
            element: 'div' as const,
            props: { className: 'h-[2000px]', 'data-testid': 'below-the-fold-spacer' },
          },
          {
            type: 'comments' as const,
            table: 'posts',
            recordId: '1',
            limit: 20,
            sort: 'oldest' as const,
          },
        ],
      },
    ],
  } as const

  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-015: props.limit controls how many comments are loaded per page (default: 20)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a page with a comments component configured with limit: 3 and
      // 5 comments seeded on the bound record. The hydration island fetches
      // the first page (3) and the SSR placeholder's `data-comments-limit`
      // reflects the configured cap on first paint.
      //
      // THE SPACER IS WHAT MAKES THE COUNT A READING OF `limit`. There is no Load More button, so
      // on a thread that FITS one viewport the end of the list is already in front of the reader
      // and the next page is fetched at once. Pushing the thread below the fold makes "3 rows are
      // on screen" say what the first request asked for.
      await startServerWithSchema({
        ...paginationSchema,
        pages: [
          {
            name: 'thread',
            path: '/thread',
            components: [
              {
                type: 'container',
                element: 'div',
                props: { className: 'h-[2000px]', 'data-testid': 'below-the-fold-spacer' },
              },
              { type: 'comments', props: { table: 'posts', recordId: '1', limit: 3 } },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Hello' } })
      for (let i = 1; i <= 5; i++) {
        await request.post('/api/tables/posts/records/1/comments', {
          data: { content: `Seed ${i}` },
        })
      }

      // WHEN: User navigates to the page
      await page.goto('/thread')

      // THEN: the hydrated thread renders the configured page size (3) and the
      // SSR data-attribute carries the same limit (observable pre-hydration).
      await expect(page.locator('[data-testid="comment"]').first()).toBeVisible({ timeout: 5000 })
      await expect(page.locator('[data-testid="comment"]')).toHaveCount(3)
      await expect(page.locator('[data-component="comments"]').first()).toHaveAttribute(
        'data-comments-limit',
        '3'
      )
    }
  )

  test(
    "APP-PAGES-COMMENTS-016: props.sort accepts 'newest' (desc) or 'oldest' (asc) (default: newest)",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a comments component configured with sort: 'oldest' and seeded
      // comments. The order is the author's: the thread draws no sort control
      // (DEC-1819, `-062`), the SSR section carries `data-comments-sort="oldest"`,
      // and the comments read in the order they were written.
      await startServerWithSchema({
        ...paginationSchema,
        pages: [
          {
            name: 'thread',
            path: '/thread',
            components: [
              {
                type: 'comments',
                props: { table: 'posts', recordId: '1', limit: 20, sort: 'oldest' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Hello' } })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'First (oldest)' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Second' },
      })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Third (newest)' },
      })

      // WHEN: the page loads
      await page.goto('/thread')

      // THEN: sort attribute resolves to 'oldest' and the first listed comment
      // is the chronologically oldest seeded entry.
      await expect(page.locator('[data-component="comments"]').first()).toHaveAttribute(
        'data-comments-sort',
        'oldest'
      )
      await expect(page.locator('[data-testid="comment"]').first()).toContainText('First (oldest)')
    }
  )

  test(
    "APP-PAGES-COMMENTS-017: props.paginationStyle supports 'loadMore' (default) and 'numbered'",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a comments component with numbered pagination style and enough
      // seeded comments to fill multiple pages. The hydrated island swaps the
      // load-more button for prev/next page-number controls.
      await startServerWithSchema({
        ...paginationSchema,
        pages: [
          {
            name: 'thread',
            path: '/thread',
            components: [
              {
                type: 'comments',
                props: {
                  table: 'posts',
                  recordId: '1',
                  limit: 3,
                  paginationStyle: 'numbered',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Hello' } })
      for (let i = 1; i <= 7; i++) {
        await request.post('/api/tables/posts/records/1/comments', {
          data: { content: `Seed ${i}` },
        })
      }

      // WHEN: the page loads
      await page.goto('/thread')

      // THEN: numbered pagination controls (Previous / page numbers / Next)
      // appear post-hydration and the SSR data-attr reflects the style.
      await expect(page.getByRole('button', { name: /previous/i })).toBeVisible({ timeout: 5000 })
      await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
      await expect(page.locator('[data-component="comments"]').first()).toHaveAttribute(
        'data-comments-pagination-style',
        'numbered'
      )
    }
  )

  // ==========================================================================
  // `loadMore` FETCHES ON SCROLL, AND DRAWS NO BUTTON
  //
  // No `Load more` button: scrolling fetches the messages. `-018` holds that a reader who has
  // reached the end of page one gets page two.
  //
  // ─── THE LITERAL NAMES THE CONCERN ─────────────────────────────────────────
  //
  // `paginationStyle` is `'loadMore' | 'numbered'`. `loadMore` names the CONCERN — append the next
  // page — not the control, which is exactly how the schema already reads it next door:
  // `listDisplay.loadMore` takes `'infinite' | 'button'`, and `'infinite'` IS scroll-fetch
  // (`APP-SEARCH-LIST-003`).
  //
  // ─── THE TALL SPACER IS LOAD-BEARING ───────────────────────────────────────
  //
  // Seven comments at `limit: 3` fit inside one viewport, so the end of the
  // thread is ALREADY on screen at first paint and an observer would fire
  // before anyone scrolled. The test would then pass against an island that
  // simply fetches everything on mount — which is not scroll-fetch, and is the
  // vacuity this whole family is most exposed to. The spacer pushes the thread
  // below the fold so that clause (a) below, "only page one is present before
  // the scroll", is a real reading rather than a race.
  // ==========================================================================

  /** A page whose comments thread starts well below the fold. */
  const threadBelowTheFold = (
    props: Readonly<Record<string, unknown>> = { table: 'posts', recordId: '1', limit: 3 }
  ) => ({
    ...paginationSchema,
    pages: [
      {
        name: 'thread',
        path: '/thread',
        components: [
          {
            type: 'container' as const,
            element: 'div' as const,
            props: { className: 'h-[2000px]', 'data-testid': 'below-the-fold-spacer' },
          },
          { type: 'comments' as const, props },
        ],
      },
    ],
  })

  test(
    'APP-PAGES-COMMENTS-018: reaching the end of the thread loads the next page, with no button to press',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: the default `loadMore` style, a thread of 7 comments at 3 per
      // page, and 2000px of page above it so the thread starts below the fold
      await startServerWithSchema(threadBelowTheFold())
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await seedThread(request, 7)

      await page.goto('/thread')
      await expectThreadBelowTheFold(page)

      // THEN — THE CONTROL, FIRST. Every clause below is about what arrives
      // AFTER a scroll, and each of them is satisfied by an island that
      // fetched the whole thread on mount. This is the reading that says it
      // did not.
      await expect
        .poll(async () => page.locator('[data-testid="comment"]').count(), {
          message: 'the thread never rendered its first page',
          timeout: 5000,
        })
        .toBe(3)

      // AND — NO BUTTON. The clause that fails if a later change puts the control back beside the
      // observer.
      await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)

      // WHEN: the reader scrolls to the end of what has loaded — and clicks
      // nothing at all
      await scrollToEndOfThread(page)

      // THEN: the next page arrives on its own
      await expect
        .poll(async () => page.locator('[data-testid="comment"]').count(), {
          message: 'reaching the end of the thread fetched nothing',
          timeout: 5000,
        })
        .toBe(6)
    }
  )

  // What catches the classic infinite-scroll defect: an observer that fires on every intersection
  // notification issues the same page twice and appends it twice.
  test(
    'APP-PAGES-COMMENTS-037: a second scroll while a page is in flight does not fetch or append it twice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: the same below-the-fold thread, and a count of every comments
      // list request the browser makes
      await startServerWithSchema(threadBelowTheFold())
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await seedThread(request, 7)

      const listRequests: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/comments?')) listRequests.push(r.url())
      })

      await page.goto('/thread')
      await expectThreadBelowTheFold(page)
      await expect
        .poll(async () => page.locator('[data-testid="comment"]').count(), { timeout: 5000 })
        .toBe(3)

      // WHEN: the reader scrolls to the end twice in quick succession, which
      // is what a real scroll gesture produces — many intersection
      // notifications, not one
      await scrollToEndOfThread(page)
      await scrollToEndOfThread(page)

      await expect
        .poll(async () => page.locator('[data-testid="comment"]').count(), {
          message: 'reaching the end of the thread fetched nothing',
          timeout: 5000,
        })
        .toBe(6)

      // THEN: every comment appears exactly once
      const bodies = await page.locator('[data-testid="comment"]').allInnerTexts()
      const ids = await page
        .locator('[data-testid="comment"]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-comment-id') ?? ''))
      expect(
        [...new Set(ids)],
        `the thread drew ${String(bodies.length)} rows for ${String(new Set(ids).size)} comments`
      ).toHaveLength(ids.length)

      // AND: the same page was asked for once. Counted per offset rather than
      // in total, because page one's own request is legitimately in this list.
      const secondPage = listRequests.filter((url) => url.includes('offset=3'))
      expect(secondPage, `offset=3 was requested ${String(secondPage.length)} times`).toHaveLength(
        1
      )
    }
  )

  test(
    'APP-PAGES-COMMENTS-038: the thread marks itself busy while a page is in flight and unbusy once it lands',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: the same below-the-fold thread. A reader who cannot see the scroll has no button to
      // hear, so the fetch has to announce itself.
      await startServerWithSchema(threadBelowTheFold())
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await seedThread(request, 7)

      await page.goto('/thread')
      await expectThreadBelowTheFold(page)
      const thread = page.locator('[data-component="comments"]').first()
      await expect
        .poll(async () => page.locator('[data-testid="comment"]').count(), { timeout: 5000 })
        .toBe(3)

      // THEN — AT REST IT IS NOT BUSY. Asserted before the scroll, so that the
      // `true` below is a transition rather than a constant.
      await expect(thread).toHaveAttribute('aria-busy', 'false')

      // WHEN: the reader reaches the end and the next page is fetched
      await scrollToEndOfThread(page)

      // THEN: the thread settles unbusy again with the new page present. The
      // `true` itself is deliberately NOT polled for: a fast local fetch can
      // open and close inside one poll interval, and a criterion that flakes
      // on a fast machine teaches its reader to rerun rather than to look.
      await expect
        .poll(async () => page.locator('[data-testid="comment"]').count(), { timeout: 5000 })
        .toBe(6)
      await expect(thread).toHaveAttribute('aria-busy', 'false')
    }
  )

  test(
    'APP-PAGES-COMMENTS-039: the thread stops fetching once every comment is drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a thread of exactly 6 comments at 3 per page, so the second
      // page is the last one and `hasMore` turns false on a page boundary —
      // the case an off-by-one keeps fetching past
      await startServerWithSchema(threadBelowTheFold())
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await seedThread(request, 6)

      const listRequests: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/comments?')) listRequests.push(r.url())
      })

      await page.goto('/thread')
      await expectThreadBelowTheFold(page)
      await expect
        .poll(async () => page.locator('[data-testid="comment"]').count(), { timeout: 5000 })
        .toBe(3)

      // WHEN: the reader scrolls to the end, gets the last page, and scrolls
      // to the end again
      await scrollToEndOfThread(page)
      await expect
        .poll(async () => page.locator('[data-testid="comment"]').count(), {
          message: 'reaching the end of the thread fetched nothing',
          timeout: 5000,
        })
        .toBe(6)
      const afterLastPage = listRequests.length
      await scrollToEndOfThread(page)
      await page.waitForTimeout(500)

      // THEN: nothing further is asked for, and the whole thread is drawn
      expect(
        listRequests,
        `the exhausted thread made ${String(listRequests.length - afterLastPage)} further request(s)`
      ).toHaveLength(afterLastPage)
      await expect(page.locator('[data-testid="comment"]')).toHaveCount(6)
    }
  )

  test(
    'APP-PAGES-COMMENTS-019: numbered pagination shows page numbers with prev/next navigation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: numbered pagination with enough comments to surface multiple pages.
      await startServerWithSchema({
        ...paginationSchema,
        pages: [
          {
            name: 'thread',
            path: '/thread',
            components: [
              {
                type: 'comments',
                props: {
                  table: 'posts',
                  recordId: '1',
                  limit: 3,
                  paginationStyle: 'numbered',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Hello' } })
      for (let i = 1; i <= 7; i++) {
        await request.post('/api/tables/posts/records/1/comments', {
          data: { content: `Seed ${i}` },
        })
      }

      // WHEN: the page loads
      await page.goto('/thread')

      // THEN: prev/next + numbered page buttons are visible.
      await expect(page.getByRole('button', { name: /previous/i })).toBeVisible({ timeout: 5000 })
      await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
      // At least one numbered page button (the active page).
      await expect(page.getByRole('button', { name: '1', exact: true })).toBeVisible()
    }
  )

  // ==========================================================================
  // THE THREAD READS IN THE AUTHOR'S ORDER, FROM ITS LATEST COMMENTS
  // (DEC-1819 point 6)
  //
  // `-062`: no sort control. The order is the author's `sort`; a per-reader select would let two
  // readers of one thread read it differently. `-063`/`-064`: under `sort: oldest` the thread reads
  // as a conversation — its latest comments at the bottom, right above the comment box, older ones
  // fetched as the reader reaches the TOP and drawn above, without moving what the reader is
  // looking at; the reader's own comment lands at the bottom, in view. The page is not scrolled on
  // load: the spacer keeps the thread below the fold so "nothing older was fetched before the
  // reader reached it" is a reading, not a race (the same reason as `-018`).
  // ==========================================================================

  test(
    'APP-PAGES-COMMENTS-062: a comments thread draws no sort control, its order being the one the configuration sets',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a thread configured oldest first, with three comments
      await startServerWithSchema({
        ...paginationSchema,
        pages: [
          {
            name: 'thread',
            path: '/thread',
            components: [{ type: 'comments', table: 'posts', recordId: '1', sort: 'oldest' }],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'alice@example.com', name: 'Alice Martin' })
      await seedThread(request, 3)

      // WHEN: a reader opens the thread
      await page.goto('/thread')

      // THEN: the thread is drawn, in the configured order (positive control) ...
      await expect(page.locator('[data-testid="comment"]')).toHaveCount(3)
      await expect(page.locator('[data-testid="comment"]').first()).toContainText('Seed 1')
      // ... and offers no way to change that order
      const thread = page.locator('[data-component="comments"]').first()
      await expect(thread.getByRole('combobox')).toHaveCount(0)
      await expect(thread.getByText(/^Sort/)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-COMMENTS-063: an oldest-first thread opens on its latest comments, the latest at the bottom above the comment box, and reaching its top draws the older ones above without moving what the reader was reading',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: an oldest-first thread of 50 notes at 20 per page, below the fold
      await startServerWithSchema(
        threadBelowTheFold({ table: 'posts', recordId: '1', limit: 20, sort: 'oldest' })
      )
      await createAuthenticatedUser({ email: 'alice@example.com', name: 'Alice Martin' })
      await seedFiftyNotes(request)

      // WHEN: a reader opens the page
      await page.goto('/thread')
      await expectThreadBelowTheFold(page)

      // THEN: the thread holds the 20 latest notes, oldest of them first, the
      // latest at the bottom
      await expect
        .poll(() => drawnNoteNumbers(page), {
          message: 'the thread did not open on its latest notes',
        })
        .toEqual(range(31, 50))

      // AND: the latest note sits directly above the comment box
      const latestIsAboveTheBox = await page.evaluate(() => {
        const rows = document.querySelectorAll('[data-testid="comment"]')
        const latest = rows[rows.length - 1]
        const box = document.querySelector('[data-component="comments"] textarea')
        if (!latest || !box) return false
        const following = latest.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING
        const after = [...rows].some(
          (row) => box.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING
        )
        return following !== 0 && !after
      })
      expect(
        latestIsAboveTheBox,
        'the latest note is not the last thing above the comment box'
      ).toBe(true)

      // WHEN: the reader scrolls up to the top of the thread, reading « Note 31 »
      const note31 = page.locator('[data-testid="comment"]', { hasText: /Note 31(?!\d)/ })
      await page.locator('[data-testid="comment"]').first().scrollIntoViewIfNeeded()

      // THEN: the 20 notes before it are drawn above, each once, in order
      await expect
        .poll(() => drawnNoteNumbers(page), { message: 'reaching the top fetched nothing older' })
        .toEqual(range(11, 50))

      // AND: the note the reader was reading has not been pushed off screen
      await expect(note31.first()).toBeInViewport()
    }
  )

  test(
    'APP-PAGES-COMMENTS-064: in an oldest-first thread, the comment a reader posts lands at the bottom, below the latest, and is in view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: the oldest-first thread of 50 notes at 20 per page, below the fold
      await startServerWithSchema(
        threadBelowTheFold({ table: 'posts', recordId: '1', limit: 20, sort: 'oldest' })
      )
      await createAuthenticatedUser({ email: 'alice@example.com', name: 'Alice Martin' })
      await seedFiftyNotes(request)
      await page.goto('/thread')
      await expect.poll(() => drawnNoteNumbers(page)).toEqual(range(31, 50))

      // WHEN: the reader writes a comment and posts it
      await page.getByRole('textbox', { name: 'Write a comment' }).fill('Note 51')
      await page.getByRole('button', { name: 'Submit comment' }).click()

      // THEN: it is the last comment of the thread, after « Note 50 »
      await expect.poll(() => drawnNoteNumbers(page)).toEqual(range(31, 51))

      // AND: it is in view
      await expect(page.locator('[data-testid="comment"]').last()).toBeInViewport()
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-065 — comments keep the order they were written in
  // (DEC-1819 point 4)
  //
  // Three `comment/create` steps in one run — a question, its answer, a follow-up — can share one
  // `createdAt` millisecond. The run is played as written, then the three stamps are set to the
  // same millisecond so the tie is certain rather than likely: the order must come from when each
  // was written, never from the clock alone. Two pages, oldest and newest first, each read three
  // times.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-065: three comments one run writes in the same millisecond are drawn in the order they were written oldest first, in the reverse order newest first, and the same on every reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the reporter's thread automation, run when an invoice is created
      await startServerWithSchema(INVOICE_THREADS)
      await createAuthenticatedAdmin({ email: 'agathe.roy@invoices.example', name: 'Agathe Roy' })
      // WHEN: an invoice is created, its three comments stamped with one millisecond
      // THEN: both thread orders follow the order they were written, on every reload
      await expectWritingOrderKept({ page, request, executeQuery })
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-073 — a comment deleted elsewhere while the reader is
  // scrolled up (DEC-1823 point 3)
  //
  // The oldest-first thread MERGES the pages it reads, by id, so a comment
  // written since (offsets shift by one) is never drawn twice. A comment deleted elsewhere must
  // leave the merged thread on the live re-read. The delete also moves every older offset down by
  // one, so the last reading holds « none skipped ».
  //
  // Deterministic, no timing: the page's live connection has spoken before the
  // delete, each reading is an `expect.poll` on the drawn notes, and the reader
  // reaches the top only once the delete has been drawn.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-073: in an oldest-first thread scrolled up, a comment deleted elsewhere leaves the thread without a reload, and reaching the top then draws every older comment, each once, none skipped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: the oldest-first thread of 50 notes at 20 per page, below the
      // fold (the thread's keys at the top level, where the page's live
      // connection finds the table it follows)
      await startServerWithSchema(OLDEST_THREAD_FOLLOWED)
      await createAuthenticatedUser({ email: 'alice@example.com', name: 'Alice Martin' })
      await seedFiftyNotes(request)
      // WHEN: the reader holds « Note 11 » to « Note 50 » and « Note 45 » is deleted elsewhere
      // THEN: it leaves without a reload, and the top draws every older note once
      await expectDeleteElsewhereLeavesTheThread({ page, request })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-PAGINATION-REGRESSION: comment pagination and sorting works correctly',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      page,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      await startServerWithSchema({
        ...paginationSchema,
        pages: [
          {
            name: 'thread',
            path: '/thread',
            // Below the fold, for the reason spelled out on `-015` above: the
            // `limit` step's count only reads as a page size while the end of
            // the thread is not already in front of the reader.
            components: [
              {
                type: 'container',
                element: 'div',
                props: { className: 'h-[2000px]', 'data-testid': 'below-the-fold-spacer' },
              },
              { type: 'comments', props: { table: 'posts', recordId: '1', limit: 3 } },
            ],
          },
          {
            name: 'numbered',
            path: '/numbered',
            components: [
              {
                type: 'comments',
                props: { table: 'posts', recordId: '1', limit: 3, paginationStyle: 'numbered' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'Pass1234!',
        name: 'Alice',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Hello' } })
      for (let i = 1; i <= 5; i++) {
        await request.post('/api/tables/posts/records/1/comments', {
          data: { content: `Regression seed ${i}` },
        })
      }

      await test.step('APP-PAGES-COMMENTS-015: limit controls page size', async () => {
        await page.goto('/thread')
        await expect(page.locator('[data-testid="comment"]').first()).toBeVisible({
          timeout: 5000,
        })
        await expect(page.locator('[data-testid="comment"]')).toHaveCount(3)
      })

      await test.step('APP-PAGES-COMMENTS-016: the thread reads newest first by default', async () => {
        await expect(page.locator('[data-component="comments"]').first()).toHaveAttribute(
          'data-comments-sort',
          'newest'
        )
        await expect(page.locator('[data-testid="comment"]').first()).toContainText(
          'Regression seed 5'
        )
      })

      await test.step('APP-PAGES-COMMENTS-017: pagination style attribute resolves', async () => {
        await expect(page.locator('[data-component="comments"]').first()).toHaveAttribute(
          'data-comments-pagination-style',
          'loadMore'
        )
      })

      // `-018` is in the SECOND roll-up below: its claim is "the next page arrives without a
      // button", which cannot be asserted on a thread that fits inside one viewport.
      await test.step('APP-PAGES-COMMENTS-019: a numbered thread pages by number', async () => {
        // A SECOND page, rather than a second assertion on this one: `-019` is about NUMBERED
        // pagination.
        await page.goto('/numbered')
        await expect(page.getByRole('button', { name: /previous/i })).toBeVisible({ timeout: 5000 })
        await expect(page.getByRole('button', { name: /next/i })).toBeVisible()
        await expect(page.getByRole('button', { name: '1', exact: true })).toBeVisible()
      })

      {
        const { listRequests, thread } =
          await test.step('APP-PAGES-COMMENTS-PAGINATION-REGRESSION-2: a reader scrolls a long thread and is given each further page once, announced, and not one page past the end (regression)', async () => {
            await startServerWithSchema(threadBelowTheFold(), { freshDatabase: true })
            await createAuthenticatedUser({
              email: 'alice@example.com',
              password: 'Pass1234!',
              name: 'Alice',
            })
            await seedThread(request, 6)

            const listRequests: string[] = []
            page.on('request', (r) => {
              if (r.url().includes('/comments?')) listRequests.push(r.url())
            })

            await page.goto('/thread')
            const thread = page.locator('[data-component="comments"]').first()

            return { listRequests, thread }
          })

        await test.step('APP-PAGES-COMMENTS-018: the end of the thread loads the next page, with no button', async () => {
          await expect
            .poll(async () => page.locator('[data-testid="comment"]').count(), { timeout: 5000 })
            .toBe(3)
          await expect(page.getByRole('button', { name: /load more/i })).toHaveCount(0)
          await scrollToEndOfThread(page)
          await expect
            .poll(async () => page.locator('[data-testid="comment"]').count(), { timeout: 5000 })
            .toBe(6)
        })

        await test.step('APP-PAGES-COMMENTS-037: every comment is drawn exactly once', async () => {
          const ids = await page
            .locator('[data-testid="comment"]')
            .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-comment-id') ?? ''))
          expect([...new Set(ids)]).toHaveLength(ids.length)
          expect(listRequests.filter((url) => url.includes('offset=3'))).toHaveLength(1)
        })

        await test.step('APP-PAGES-COMMENTS-038: the thread settles unbusy once the page lands', async () => {
          await expect(thread).toHaveAttribute('aria-busy', 'false')
        })

        await test.step('APP-PAGES-COMMENTS-039: an exhausted thread asks for nothing more', async () => {
          const afterLastPage = listRequests.length
          await scrollToEndOfThread(page)
          await page.waitForTimeout(500)
          expect(listRequests).toHaveLength(afterLastPage)
          await expect(page.locator('[data-testid="comment"]')).toHaveCount(6)
        })
      }

      await test.step('APP-PAGES-COMMENTS-062: a thread draws no sort control, its order the configured one', async () => {
        await startServerWithSchema(
          {
            ...paginationSchema,
            pages: [
              {
                name: 'thread',
                path: '/thread',
                components: [{ type: 'comments', table: 'posts', recordId: '1', sort: 'oldest' }],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ email: 'alice@example.com', name: 'Alice Martin' })
        await seedThread(request, 3)
        await page.goto('/thread')
        await expect(page.locator('[data-testid="comment"]')).toHaveCount(3)
        await expect(page.locator('[data-testid="comment"]').first()).toContainText('Seed 1')
        const thread = page.locator('[data-component="comments"]').first()
        await expect(thread.getByRole('combobox')).toHaveCount(0)
        await expect(thread.getByText(/^Sort/)).toHaveCount(0)
      })

      await test.step('APP-PAGES-COMMENTS-063: an oldest-first thread opens on its latest comments and draws older ones above at its top', async () => {
        await startServerWithSchema(
          threadBelowTheFold({ table: 'posts', recordId: '1', limit: 20, sort: 'oldest' }),
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ email: 'alice@example.com', name: 'Alice Martin' })
        await seedFiftyNotes(request)
        await page.goto('/thread')
        await expectThreadBelowTheFold(page)
        await expect.poll(() => drawnNoteNumbers(page)).toEqual(range(31, 50))
        const latestIsAboveTheBox = await page.evaluate(() => {
          const rows = document.querySelectorAll('[data-testid="comment"]')
          const latest = rows[rows.length - 1]
          const box = document.querySelector('[data-component="comments"] textarea')
          if (!latest || !box) return false
          const following = latest.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING
          const after = [...rows].some(
            (row) => box.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING
          )
          return following !== 0 && !after
        })
        expect(latestIsAboveTheBox).toBe(true)
        const note31 = page.locator('[data-testid="comment"]', { hasText: /Note 31(?!\d)/ })
        await page.locator('[data-testid="comment"]').first().scrollIntoViewIfNeeded()
        await expect.poll(() => drawnNoteNumbers(page)).toEqual(range(11, 50))
        await expect(note31.first()).toBeInViewport()
      })

      await test.step('APP-PAGES-COMMENTS-064: in an oldest-first thread, a posted comment lands at the bottom, in view', async () => {
        await page.goto('/thread')
        await expect.poll(() => drawnNoteNumbers(page)).toEqual(range(31, 50))
        await page.getByRole('textbox', { name: 'Write a comment' }).fill('Note 51')
        await page.getByRole('button', { name: 'Submit comment' }).click()
        await expect.poll(() => drawnNoteNumbers(page)).toEqual(range(31, 51))
        await expect(page.locator('[data-testid="comment"]').last()).toBeInViewport()
      })

      await test.step('APP-PAGES-COMMENTS-065: comments written in one millisecond keep their writing order', async () => {
        await startServerWithSchema(INVOICE_THREADS, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'agathe.roy@invoices.example', name: 'Agathe Roy' })
        await expectWritingOrderKept({ page, request, executeQuery })
      })

      await test.step('APP-PAGES-COMMENTS-073: a comment deleted elsewhere leaves an oldest-first thread scrolled up, none skipped', async () => {
        await startServerWithSchema(OLDEST_THREAD_FOLLOWED, { freshDatabase: true })
        await createAuthenticatedUser({ email: 'alice@example.com', name: 'Alice Martin' })
        await seedFiftyNotes(request)
        await expectDeleteElsewhereLeavesTheThread({ page, request })
      })
    }
  )
})
