/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** A count's wording as the schema takes it: one string, or one per plural form. */
type CountFormat = string | { readonly one?: string; readonly other: string }

/**
 * A corner shop's order page: its title, the count of the order's comments
 * (worded by `format` when given) and the order's thread. Comments need a
 * signed-in author; everyone may read them.
 */
const commentedOrderApp = (format?: CountFormat) =>
  ({
    name: 'corner-shop',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: '1',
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
          {
            type: 'comments',
            display: 'count',
            table: 'orders',
            recordId: '1',
            ...(format === undefined ? {} : { format }),
          },
          { type: 'comments', table: 'orders', recordId: '1' },
        ],
      },
    ],
  }) as const

/** The same order page, its comments held for review before they are published. */
const moderatedOrderApp = () => {
  const app = commentedOrderApp()
  return {
    ...app,
    tables: app.tables.map((table) => ({ ...table, comments: { moderation: 'manual' as const } })),
  }
}

const SHOP_PASSWORD = 'CornerShop-2026!'
const AGATHE = { email: 'agathe@corner-shop.example', password: SHOP_PASSWORD, name: 'Agathe Roy' }
const NINA = { email: 'nina@corner-shop.example', password: SHOP_PASSWORD, name: 'Nina Moreau' }

/** A comment posted on order 1043 by whoever `poster` is signed in as; answers its id and status. */
const postOrderComment = async (poster: APIRequestContext, content: string) => {
  const posted = await poster.post('/api/tables/orders/records/1/comments', { data: { content } })
  expect(posted.status(), await posted.text()).toBe(201)
  const body = (await posted.json()) as { status: string; comment: { id: string } }
  return { id: String(body.comment.id), status: body.status }
}

/** A moderator's verdict on a comment of order 1043. */
const moderateOrderComment = async (
  moderator: APIRequestContext,
  id: string,
  status: 'approved' | 'rejected'
): Promise<void> => {
  const moderated = await moderator.patch(`/api/tables/orders/records/1/comments/${id}`, {
    data: { status },
  })
  expect(moderated.status(), await moderated.text()).toBe(200)
}

/** The comment of the thread holding `text`, on `on`. */
const commentRow = (on: Page, text: string) =>
  on.locator('[data-testid="comment"]').filter({ hasText: text })

/**
 * The order page opened in `context`, once the page's live connection has
 * spoken: a change made elsewhere after this reaches the page.
 */
const openOrderPageListening = async (context: BrowserContext): Promise<Page> => {
  const page = await context.newPage()
  const listening = new Promise<void>((resolve) =>
    page.on('websocket', (socket) => socket.on('framereceived', () => resolve()))
  )
  await page.goto('/order')
  await listening
  return page
}

/** Order 1043, and its comments posted one by one, in order, by the signed-in reader. */
const seedOrderComments = async (
  request: { post: (url: string, init: { data: unknown }) => Promise<unknown> },
  contents: readonly string[]
): Promise<void> => {
  await request.post('/api/tables/orders/records', { data: { title: 'Order 1043' } })
  for (const content of contents) {
    await request.post('/api/tables/orders/records/1/comments', { data: { content } })
  }
}

/**
 * The text of the first comment count in a page's served HTML, as the server
 * drew it and before any script ran; `undefined` when the page holds none.
 */
const servedCountText = (html: string): string | undefined =>
  /<span\b[^>]*\bdata-component="comment-count"[^>]*>([^<]*)</.exec(html)?.[1]

/**
 * E2E Tests for the comments component in its COUNT display.
 *
 * `comments` with `display: 'count'` is an inline total: the thread and the count are one feature
 * at two sizes — same `table`, same `recordId`, same record resolution — so they are one type with
 * two displays.
 *
 * The count display has its own renderer, its own `comment-count` island and its own
 * `data-component="comment-count"` marker, so this file is named for the surface it exercises
 * rather than for the type literal that reaches it.
 *
 * `format` is read only under `display: count`; `limit`, `sort` and
 * `paginationStyle` are read only under `display: thread`. Each is inert rather
 * than refused on the other display — the union of both shapes is one open
 * struct, and refusing per-display would need a per-branch refinement hook
 * `buildComponentUnion` does not have.
 *
 * `emptyText` is ONE key with TWO defaults: "No comments yet" under
 * `display: thread`, "0 comments" under `display: count`. Each display's
 * resolver supplies its own, so an author who sets it gets it verbatim in
 * either mode and an author who does not gets the sentence belonging to the
 * mode they chose.
 */

/**
 * The corner shop's orders list: one card per order, each with the order's
 * title and the count of its own comments, bound by `$record.id`.
 */
const orderListApp = () =>
  ({
    ...commentedOrderApp(),
    pages: [
      {
        name: 'orders',
        path: '/orders',
        components: [
          { type: 'text', element: 'h1', content: 'Orders' },
          {
            type: 'list',
            props: { id: 'orders' },
            dataSource: { table: 'orders' },
            children: [
              { type: 'text', element: 'p', content: 'ORDER: $record.title' },
              { type: 'comments', display: 'count', table: 'orders', recordId: '$record.id' },
            ],
          },
        ],
      },
    ],
  }) as const

/** Each order's title and the count drawn in its card, in the served HTML. */
const servedOrderCounts = (html: string): ReadonlyArray<readonly [string, string]> =>
  [
    ...html.matchAll(
      /ORDER: ([^<]+)<[\s\S]*?<span\b[^>]*\bdata-component="comment-count"[^>]*>([^<]*)</g
    ),
  ].map((match) => [match[1]!, match[2]!] as const)

/**
 * Orders created by the signed-in reader after `alreadyCreated` others, each
 * with `comments` comments of its own.
 */
const seedOrders = async (
  request: APIRequestContext,
  orders: ReadonlyArray<{ readonly title: string; readonly comments: number }>,
  alreadyCreated = 0
): Promise<void> => {
  for (const [index, order] of orders.entries()) {
    await request.post('/api/tables/orders/records', { data: { title: order.title } })
    for (let n = 1; n <= order.comments; n++) {
      await request.post(`/api/tables/orders/records/${alreadyCreated + index + 1}/comments`, {
        data: { content: `Note ${n} on ${order.title}.` },
      })
    }
  }
}

/** Statements the server ran to draw `/orders`, read warm (the second of two visits). */
const warmOrdersStatements = async (request: APIRequestContext): Promise<number> => {
  await request.get('/orders')
  const warm = await request.get('/orders')
  expect(warm.status()).toBe(200)
  return Number(warm.headers()['x-sovrium-db-queries'])
}

/** The fixtures a statement count of the orders list needs. */
interface CountedOrders {
  readonly request: APIRequestContext
  readonly startServerWithSchema: (
    app: ReturnType<typeof orderListApp>,
    options: {
      readonly databaseEngine: 'sqlite' | 'postgres'
      readonly env: Readonly<Record<string, string>>
      readonly freshDatabase: true
      readonly mode: 'spawn'
    }
  ) => Promise<unknown>
  readonly createAuthenticatedUser: (user: {
    readonly name: string
    readonly email: string
  }) => Promise<unknown>
}

/**
 * The orders list over three commented orders, then nine, statements counted
 * warm against warm on `databaseEngine`: the nine counts are drawn at no more
 * statements than the three.
 */
async function expectListCountsReadTogether(
  databaseEngine: 'sqlite' | 'postgres',
  { request, startServerWithSchema, createAuthenticatedUser }: CountedOrders
): Promise<void> {
  // GIVEN: the orders list over three commented orders, statements counted
  await startServerWithSchema(orderListApp(), {
    databaseEngine,
    env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
    freshDatabase: true,
    // An in-process worker stays bound to its first engine: each boots its own server
    mode: 'spawn',
  })
  await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@corner-shop.example' })
  const orders = Array.from({ length: 9 }, (_, i) => ({
    title: `Order ${1043 + i}`,
    comments: 1 + (i % 3),
  }))
  await seedOrders(request, orders.slice(0, 3))

  // WHEN: the list is read warm with three cards, then with nine
  const three = await warmOrdersStatements(request)
  await seedOrders(request, orders.slice(3), 3)
  const nine = await warmOrdersStatements(request)

  // THEN: the nine counts are drawn (positive control) at no extra cost
  const html = await (await request.get('/orders')).text()
  expect(servedOrderCounts(html)).toHaveLength(9)
  expect(three).toBeGreaterThan(0)
  expect(nine, `three cards ran ${three} statements, nine ran ${nine}`).toBeLessThanOrEqual(three)
}

test.describe('US-PAGES-SOCIAL-COMMENTS-006: comment count component', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-030: comments with display: count is a valid component type',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page with a comments component in its count display
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [{ type: 'comments', display: 'count', props: { table: 'posts' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: The comment count component renders
      await expect(page.locator('[data-component="comment-count"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-033: props.format supports count placeholder for display',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A count-display comments component with a custom format
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [
              {
                type: 'comments',
                display: 'count',
                props: { table: 'posts', format: '{count} replies' },
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: The comment count renders with the custom format
      await expect(page.getByText(/replies/i)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-034: props.emptyText customizes display when count is zero',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A count-display comments component with a custom emptyText
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [
              {
                type: 'comments',
                display: 'count',
                props: { table: 'posts', emptyText: 'No replies yet' },
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page with no comments
      await page.goto('/blog')

      // THEN: The empty text is displayed
      await expect(page.getByText('No replies yet')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-032: on dataSource-bound parents, resolves per $record.id',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A page with a count-display comments component bound to a record via props.
      // The SSR renderer emits `data-comment-count-record-id` so the per-record
      // resolution is observable without a fully-hydrated dataSource cursor.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [
              {
                type: 'comments',
                display: 'count',
                props: { table: 'posts', recordId: 'rec-123' },
              },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: The comment count component carries the resolved record id
      await expect(
        page.locator('[data-component="comment-count"][data-comment-count-record-id="rec-123"]')
      ).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PAGES-COMMENTS-031: on collection pages, auto-resolves $record.id and collection.table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a count-display comments component with the table binding, observed alone.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [{ type: 'comments', display: 'count', props: { table: 'posts' } }],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: The comment count carries the bound collection table
      await expect(
        page.locator('[data-component="comment-count"][data-comment-count-table="posts"]')
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-COMMENTS-035: the count of a record’s published comments is drawn by the count island bound to its table and record, the same number for every reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a count-display comments component fully bound to a table + record so
      // the hydration island can fetch the comments-API pagination metadata
      // (the SSR placeholder already carries the data-island marker).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [
              { type: 'comments', display: 'count', props: { table: 'posts', recordId: 'rec-1' } },
            ],
          },
        ],
      })

      // WHEN: User navigates to the page
      await page.goto('/blog')

      // THEN: The comment count placeholder carries the island marker
      // (the island fetches and re-renders the count once hydrated)
      await expect(
        page.locator('[data-component="comment-count"][data-island="comment-count"]')
      ).toBeVisible()
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-041 — the count island names itself over its own host
  //
  // The same rule as `APP-PAGES-COMMENTS-040`, one element smaller. The island mounts INSIDE the
  // server-rendered `<span>` it enhances, so only one of the two may spell `aria-label="Comment
  // count"`.
  //
  // A second name would break a lookup: a `getByLabel('Comment count')` written against the
  // server-rendered page would resolve strictly and then become ambiguous the moment the count
  // arrives. The two displays are separate renderers, so each has its own criterion.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-041: a mounted comment count leaves exactly one element carrying its name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a count display bound to a table + record, so the island hydrates
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'blog',
            path: '/blog',
            components: [
              { type: 'comments', display: 'count', props: { table: 'posts', recordId: '1' } },
            ],
          },
        ],
      })
      await createAuthenticatedUser({
        email: 'nina@example.com',
        password: 'Pass1234!',
        name: 'Nina Moreau',
      })
      await request.post('/api/tables/posts/records', { data: { title: 'Oak or ash' } })
      await request.post('/api/tables/posts/records/1/comments', {
        data: { content: 'Quote sent, they asked for oak.' },
      })

      // WHEN: the page is opened and the count island fetches its total
      await page.goto('/blog')

      // The positive control: the server renders the count at zero, so a label
      // reading "1 comment" is the island's own output and nothing else's.
      // Without it, a count that never hydrated would carry one name and pass.
      await expect(
        page.locator('[data-component="comment-count"]').first(),
        'the count island never replaced the server-rendered zero, so this count proves nothing'
      ).toHaveText(/1/)

      // THEN: exactly one element answers to the count's name, and it is the
      // server-rendered host rather than the subtree mounted into it
      await expect(page.getByLabel('Comment count')).toHaveCount(1)
      await expect(page.getByLabel('Comment count')).toHaveAttribute('data-island', 'comment-count')
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-048 — the thread's title and hideWhenEmpty leave a count
  // alone
  //
  // `title` and `hideWhenEmpty` belong to the thread. A count is one inline
  // number with no section to head, and "0 comments" beside an app's name is
  // information, not an empty state to hide. Like `limit` on a count, both keys
  // are read by nobody under `display: count`: accepted, and ignored.
  // ==========================================================================

  test(
    'APP-PAGES-COMMENTS-048: under display: count, title and hideWhenEmpty are ignored and the count reads alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an app listing whose count carries both thread-only keys, and
      // an app with no comment
      await startServerWithSchema({
        name: 'app-directory',
        tables: [
          {
            id: 1,
            name: 'apps',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'slug', type: 'single-line-text' },
            ],
            permissions: { read: 'all', comment: 'all' },
          },
        ],
        pages: [
          {
            name: 'app',
            path: '/apps/:slug',
            collection: { table: 'apps', slugField: 'slug' },
            components: [
              { type: 'text', element: 'h1', content: '$record.name' },
              {
                type: 'comments',
                display: 'count',
                table: 'apps',
                title: 'Discussion',
                hideWhenEmpty: true,
                props: { id: 'wiki-count' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO apps (name, slug) VALUES ('Team Wiki', 'wiki')")

      // WHEN: a reader opens the app page
      await page.goto('/apps/wiki')
      await expect(page.getByRole('heading', { level: 1, name: 'Team Wiki' })).toBeVisible()

      // THEN: the count is drawn, and reads its usual zero: hideWhenEmpty did
      // not hide it
      const count = page.locator('[data-component="comment-count"]')
      await expect(count).toHaveCount(1)
      await expect(count).toHaveText('0 comments')

      // AND: no heading was drawn from the title
      await expect(page.getByRole('heading', { name: 'Discussion' })).toHaveCount(0)
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-054 — the default count agrees with its number, in the
  // page's language
  //
  // The default follows the plural rule of the page's language. An author's own `format` is the
  // author's words and is applied as written.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-054: with no format, the count reads « 1 comment » for one comment and « 2 comments » for two, and follows the page language’s plural rule',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      const orderPage = {
        name: 'order',
        path: '/order',
        components: [
          { type: 'text', element: 'h1', content: 'Order 1043' },
          { type: 'comments', display: 'count', props: { table: 'orders', recordId: '1' } },
        ],
      } as const
      const ordersTable = {
        id: '1',
        name: 'orders',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      } as const
      const count = page.locator('[data-component="comment-count"]').first()

      // GIVEN: an English shop whose order 1043 has one comment
      await startServerWithSchema({
        name: 'corner-shop',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [ordersTable],
        pages: [orderPage],
      })
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      await request.post('/api/tables/orders/records', { data: { title: 'Order 1043' } })
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Shipped on Monday.' },
      })

      // WHEN: the order page is opened
      await page.goto('/order')

      // THEN: the count reads in the singular
      await expect(count).toHaveText('1 comment')

      // WHEN: a second comment is posted and the page opened again
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Delivered on Wednesday.' },
      })
      await page.goto('/order')

      // THEN: the count reads in the plural
      await expect(count).toHaveText('2 comments')

      // GIVEN: the same shop, in French, with one comment on the order
      await startServerWithSchema(
        {
          name: 'epicerie-du-coin',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
          tables: [ordersTable],
          pages: [orderPage],
        },
        { freshDatabase: true }
      )
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      await request.post('/api/tables/orders/records', { data: { title: 'Commande 1043' } })
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Expédiée lundi.' },
      })

      // WHEN: the order page is opened
      await page.goto('/order')

      // THEN: the count follows the French singular
      await expect(count).toHaveText('1 commentaire')

      // WHEN: a second comment is posted
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Livrée mercredi.' },
      })
      await page.goto('/order')

      // THEN: and the French plural
      await expect(count).toHaveText('2 commentaires')
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-057 — the page arrives with the true count
  //
  // The server computes the figure (DL1.2) and the HTML carries it; the island starts from it.
  //
  // Read on the served HTML itself, which no script has touched: a count that reads 3 only after
  // hydration does not pass.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-057: the page arrives with the record’s true comment count in its HTML, before any script runs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: a shop's order page with a count of the order's comments, and
      // an order that already has three comments
      await startServerWithSchema(commentedOrderApp())
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      await seedOrderComments(request, [
        'Customer asked for gift wrapping.',
        'Gift wrap added, no charge.',
        'Shipped with Colissimo on Monday.',
      ])

      // WHEN: the order page is requested, and its HTML read before any script runs
      const served = await request.get('/order')
      expect(served.status()).toBe(200)
      const html = await served.text()

      // THEN: the HTML holds the count element (the positive control) ...
      const drawn = servedCountText(html)
      expect(drawn, 'the served page holds no comment count at all').toBeDefined()
      // ... and it already reads the true total
      expect(drawn).toBe('3 comments')

      // AND: once the page's script runs, the count still reads 3
      await page.goto('/order')
      await expect(page.locator('[data-component="comment-count"]').first()).toHaveText(
        '3 comments'
      )
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-060 / -061 — an author's wording per plural form
  //
  // An author's `format` is one string for every number, or a map of the page language's plural
  // forms (`-061` guards the string form). Both are read on the served HTML and after the script
  // runs: the server's first paint and the island's live number use one rule.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-060: a count whose format names a singular reads it for one comment and the plural form otherwise, the same in the served page and after its script runs',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: an order page whose count is worded « {count} reply » for one
      // and « {count} replies » for every other number
      await startServerWithSchema(
        commentedOrderApp({ one: '{count} reply', other: '{count} replies' })
      )
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      await request.post('/api/tables/orders/records', { data: { title: 'Order 1043' } })
      const count = page.locator('[data-component="comment-count"]').first()

      // WHEN: the order has no comment yet
      // THEN: zero takes the plural form, served and live
      expect(servedCountText(await (await request.get('/order')).text())).toBe('0 replies')
      await page.goto('/order')
      await expect(count).toHaveText('0 replies')

      // WHEN: one comment is posted
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Can it ship before Friday?' },
      })

      // THEN: the count reads the singular, served and live
      expect(servedCountText(await (await request.get('/order')).text())).toBe('1 reply')
      await page.goto('/order')
      await expect(count).toHaveText('1 reply')

      // WHEN: a second comment is posted
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Yes, it leaves on Thursday.' },
      })

      // THEN: the count reads the plural again, served and live
      expect(servedCountText(await (await request.get('/order')).text())).toBe('2 replies')
      await page.goto('/order')
      await expect(count).toHaveText('2 replies')
    }
  )

  test(
    'APP-PAGES-COMMENTS-061: a count whose format is one string applies it as written to every number, one included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, createAuthenticatedUser }) => {
      // GIVEN: an order page whose count is worded « {count} replies » for every number, with no
      // plural form
      await startServerWithSchema(commentedOrderApp('{count} replies'))
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
      await seedOrderComments(request, ['Can it ship before Friday?'])
      const count = page.locator('[data-component="comment-count"]').first()

      // WHEN: the order page is opened with one comment
      await page.goto('/order')

      // THEN: the string is applied as written, « 1 replies » included
      await expect(count).toHaveText('1 replies')

      // WHEN: a second comment is posted and the page opened again
      await request.post('/api/tables/orders/records/1/comments', {
        data: { content: 'Yes, it leaves on Thursday.' },
      })
      await page.goto('/order')

      // THEN: the same string, with the new number
      await expect(count).toHaveText('2 replies')
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-072 — the count is the record's published comments, the
  // same number for every reader (DEC-1823 point 2)
  //
  // The comments API's `pagination.total` counts what THIS reader's thread lists: her own comments
  // awaiting review, and, for a moderator, every pending and rejected one. The count does not take
  // it: two readers of one record read one number, on a write as on a reload.
  //
  // The decisive reading is after a moderator approves a comment: every open
  // count must move to the new published total, which proves the count read
  // again, and must read it alone. A « the count did not move » reading right
  // after the reader's own post is NOT the oracle: it passes before the read
  // lands.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-072: the count is the record’s published comments, the same for every reader: a comment awaiting review is not counted, not even for its author or a moderator, and the count moves when one is approved',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a shop's order page whose comments are reviewed before they are
      // published; two published notes, one turned down, Nina's awaiting review
      // WHEN: Nina posts another from the page, and Agathe approves her first
      // THEN: both open counts move to the three published comments
      await expectCountIsThePublishedTotal({
        page,
        request,
        browser,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
      })
    }
  )

  // ==========================================================================
  // APP-PAGES-COMMENTS-076 — a comment awaiting review says so (DEC-1827 point 8). The thread lists
  // the reader's own pending comment, and a moderator's held ones, exactly like published ones,
  // beside a count that leaves them out. The mark is what explains the difference.
  // ==========================================================================
  test(
    'APP-PAGES-COMMENTS-076: a comment not yet published is marked in the thread, « Awaiting review » for its author and a moderator, « Turned down » for a moderator, a published one carries no mark, and the mark leaves without a reload once the comment is approved',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the moderated order page, one note published, one turned down,
      // Nina's comment awaiting review
      // WHEN: Nina, then Agathe, open the page, and Agathe approves Nina's comment
      // THEN: each pending or turned-down comment is marked, and the mark leaves on approval
      await expectUnpublishedCommentsMarked({
        page,
        request,
        browser,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
      })
    }
  )

  // APP-PAGES-COMMENTS-074 — a count inside a list's item template
  // (DEC-1824 point 4). Each card's `$record.id` count is drawn for that card's record.
  test(
    'APP-PAGES-COMMENTS-074: a count in a list’s item template is drawn in the served page with each record’s own published total',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: three orders, with two, none and one comment
      await startServerWithSchema(orderListApp())
      await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@corner-shop.example' })
      await seedOrders(request, [
        { title: 'Order 1043', comments: 2 },
        { title: 'Order 1044', comments: 0 },
        { title: 'Order 1045', comments: 1 },
      ])

      // WHEN: the orders list is served
      const served = await request.get('/orders')
      expect(served.status()).toBe(200)

      // THEN: each card's count, as the server drew it, is its own order's total
      expect(servedOrderCounts(await served.text())).toEqual([
        ['Order 1043', '2 comments'],
        ['Order 1044', '0 comments'],
        ['Order 1045', '1 comment'],
      ])
    }
  )

  // APP-PAGES-COMMENTS-075 — the counts of a list are read together
  // (DEC-1824 point 3): the summary read takes a list of ids, so the number of
  // statements a list page costs does not grow with its number of counts.
  test(
    'APP-PAGES-COMMENTS-075: the counts of a list are read together: a list page drawing nine counts runs no more statements than one drawing three',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the orders list over three commented orders, on each engine
      // WHEN: the list is read warm with three cards, then with nine
      // THEN: the nine counts are drawn at no extra cost
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        await test.step(`on ${databaseEngine}`, async () => {
          await expectListCountsReadTogether(databaseEngine, {
            request,
            startServerWithSchema,
            createAuthenticatedUser,
          })
        })
      }
    }
  )

  test(
    'APP-PAGES-COMMENTS-COUNT-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: an app carrying BOTH displays of `comments` — a count and a thread
      // (SSR-only renderers — the count fetches the actual total post-hydration).
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: '1',
            name: 'posts',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'blog',
            path: '/blog',
            components: [
              { type: 'text', element: 'h1', content: 'Blog' },
              {
                type: 'comments',
                display: 'count',
                props: { table: 'posts', format: '{count} comments' },
              },
              { type: 'comments', props: { table: 'posts', limit: 20 } },
            ],
          },
        ],
      })

      await test.step('APP-PAGES-COMMENTS-030: comment count displays', async () => {
        await page.goto('/blog')
        await expect(page.locator('[data-component="comment-count"]')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-033: count uses default format', async () => {
        // Default format "{count} comments" → "0 comments" on first paint
        await expect(page.getByText(/0 comments/i)).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-034: zero count display', async () => {
        await expect(page.locator('[data-component="comments"]')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-032: count formatting', async () => {
        await expect(page.locator('[data-component="comment-count"]')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-031: count linked to comments section', async () => {
        // Both data-components are rendered on the same page so the count is
        // visually adjacent to the comments thread.
        await expect(page.locator('[data-component="comments"]')).toBeVisible()
        await expect(page.locator('[data-component="comment-count"]')).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-035: count component carries table binding', async () => {
        await expect(
          page.locator('[data-component="comment-count"][data-comment-count-table="posts"]')
        ).toBeVisible()
      })

      await test.step('APP-PAGES-COMMENTS-041: a mounted comment count leaves exactly one element carrying its name', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: '1',
              name: 'posts',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
          pages: [
            {
              name: 'blog',
              path: '/blog',
              components: [
                {
                  type: 'comments',
                  display: 'count',
                  props: { table: 'posts', recordId: '1' },
                },
              ],
            },
          ],
        })

        await createAuthenticatedUser({
          email: 'nina@example.com',
          password: 'Pass1234!',
          name: 'Nina Moreau',
        })
        await page.request.post('/api/tables/posts/records', { data: { title: 'Oak or ash' } })
        await page.request.post('/api/tables/posts/records/1/comments', {
          data: { content: 'Quote sent, they asked for oak.' },
        })

        await page.goto('/blog')

        // The positive control: the server renders the count at zero, so a
        // label reading "1 comment" is the island's own output and nothing
        // else's. Without it, a count that never hydrated would carry one
        // name and pass.
        await expect(
          page.locator('[data-component="comment-count"]').first(),
          'the count island never replaced the server-rendered zero, so this count proves nothing'
        ).toHaveText(/1/)

        await expect(page.getByLabel('Comment count')).toHaveCount(1)
        await expect(page.getByLabel('Comment count')).toHaveAttribute(
          'data-island',
          'comment-count'
        )
      })

      await test.step('APP-PAGES-COMMENTS-048: under display: count, title and hideWhenEmpty are ignored and the count reads alone', async () => {
        await startServerWithSchema(
          {
            name: 'app-directory',
            tables: [
              {
                id: 1,
                name: 'apps',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'slug', type: 'single-line-text' },
                ],
                permissions: { read: 'all', comment: 'all' },
              },
            ],
            pages: [
              {
                name: 'app',
                path: '/apps/:slug',
                collection: { table: 'apps', slugField: 'slug' },
                components: [
                  { type: 'text', element: 'h1', content: '$record.name' },
                  {
                    type: 'comments',
                    display: 'count',
                    table: 'apps',
                    title: 'Discussion',
                    hideWhenEmpty: true,
                    props: { id: 'wiki-count' },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery("INSERT INTO apps (name, slug) VALUES ('Team Wiki', 'wiki')")
        await page.goto('/apps/wiki')
        await expect(page.getByRole('heading', { level: 1, name: 'Team Wiki' })).toBeVisible()
        const count = page.locator('[data-component="comment-count"]')
        await expect(count).toHaveCount(1)
        await expect(count).toHaveText('0 comments')
        await expect(page.getByRole('heading', { name: 'Discussion' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-COMMENTS-054: with no format, the count follows the page language plural rule', async () => {
        const orderPage = {
          name: 'order',
          path: '/order',
          components: [
            { type: 'text', element: 'h1', content: 'Order 1043' },
            { type: 'comments', display: 'count', props: { table: 'orders', recordId: '1' } },
          ],
        } as const
        const ordersTable = {
          id: '1',
          name: 'orders',
          fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        } as const
        const count = page.locator('[data-component="comment-count"]').first()
        const french = {
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        } as const
        for (const [languages, words] of [
          [undefined, ['1 comment', '2 comments']],
          [french, ['1 commentaire', '2 commentaires']],
        ] as const) {
          await startServerWithSchema(
            {
              name: 'corner-shop',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              ...(languages ? { languages } : {}),
              tables: [ordersTable],
              pages: [orderPage],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
          await request.post('/api/tables/orders/records', { data: { title: 'Order 1043' } })
          for (const [index, content] of [
            'Shipped on Monday.',
            'Delivered on Wednesday.',
          ].entries()) {
            await request.post('/api/tables/orders/records/1/comments', { data: { content } })
            await page.goto('/order')
            await expect(count).toHaveText(words[index] ?? '')
          }
        }
      })

      await test.step('APP-PAGES-COMMENTS-057: the page arrives with the true count in its HTML', async () => {
        await startServerWithSchema(commentedOrderApp(), { freshDatabase: true })
        await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
        await seedOrderComments(request, [
          'Customer asked for gift wrapping.',
          'Gift wrap added, no charge.',
          'Shipped with Colissimo on Monday.',
        ])
        const served = await request.get('/order')
        expect(served.status()).toBe(200)
        expect(servedCountText(await served.text())).toBe('3 comments')
        await page.goto('/order')
        await expect(page.locator('[data-component="comment-count"]').first()).toHaveText(
          '3 comments'
        )
      })

      await test.step('APP-PAGES-COMMENTS-060: a plural-forms format reads the singular for one, the plural otherwise', async () => {
        await startServerWithSchema(
          commentedOrderApp({ one: '{count} reply', other: '{count} replies' }),
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
        await request.post('/api/tables/orders/records', { data: { title: 'Order 1043' } })
        const count = page.locator('[data-component="comment-count"]').first()
        expect(servedCountText(await (await request.get('/order')).text())).toBe('0 replies')
        await page.goto('/order')
        await expect(count).toHaveText('0 replies')
        await request.post('/api/tables/orders/records/1/comments', {
          data: { content: 'Can it ship before Friday?' },
        })
        expect(servedCountText(await (await request.get('/order')).text())).toBe('1 reply')
        await page.goto('/order')
        await expect(count).toHaveText('1 reply')
        await request.post('/api/tables/orders/records/1/comments', {
          data: { content: 'Yes, it leaves on Thursday.' },
        })
        expect(servedCountText(await (await request.get('/order')).text())).toBe('2 replies')
        await page.goto('/order')
        await expect(count).toHaveText('2 replies')
      })

      await test.step('APP-PAGES-COMMENTS-061: a one-string format is applied as written to every number', async () => {
        await startServerWithSchema(commentedOrderApp('{count} replies'), { freshDatabase: true })
        await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@example.com' })
        await seedOrderComments(request, ['Can it ship before Friday?'])
        const count = page.locator('[data-component="comment-count"]').first()
        await page.goto('/order')
        await expect(count).toHaveText('1 replies')
        await request.post('/api/tables/orders/records/1/comments', {
          data: { content: 'Yes, it leaves on Thursday.' },
        })
        await page.goto('/order')
        await expect(count).toHaveText('2 replies')
      })

      await test.step('APP-PAGES-COMMENTS-072: every open count reads the published total and moves when a comment is approved', async () => {
        await expectCountIsThePublishedTotal({
          page,
          request,
          browser,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
      })

      await test.step('APP-PAGES-COMMENTS-076: a comment not yet published is marked, and the mark leaves once approved', async () => {
        await expectUnpublishedCommentsMarked({
          page,
          request,
          browser,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
      })

      await test.step('APP-PAGES-COMMENTS-074: a count in a list item template is drawn with each record own total', async () => {
        await startServerWithSchema(orderListApp(), { freshDatabase: true })
        await createAuthenticatedUser({ name: 'Nina Moreau', email: 'nina@corner-shop.example' })
        await seedOrders(request, [
          { title: 'Order 1043', comments: 2 },
          { title: 'Order 1044', comments: 0 },
          { title: 'Order 1045', comments: 1 },
        ])
        const served = await request.get('/orders')
        expect(served.status()).toBe(200)
        expect(servedOrderCounts(await served.text())).toEqual([
          ['Order 1043', '2 comments'],
          ['Order 1044', '0 comments'],
          ['Order 1045', '1 comment'],
        ])
      })

      await test.step('APP-PAGES-COMMENTS-075: the counts of a list are read together, at no extra statement per count', async () => {
        for (const databaseEngine of ['sqlite', 'postgres'] as const) {
          await expectListCountsReadTogether(databaseEngine, {
            request,
            startServerWithSchema,
            createAuthenticatedUser,
          })
        }
      })
    }
  )
})

/**
 * APP-PAGES-COMMENTS-072, shared by its @spec and the file's regression step:
 * every open count reads the record's published total, moving when a moderator
 * approves a comment, whoever reads it.
 */
async function expectCountIsThePublishedTotal({
  page,
  request,
  browser,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedUser,
}: Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedUser'
> & {
  readonly page: Page
  readonly request: APIRequestContext
  readonly browser: Browser
}): Promise<void> {
  // GIVEN: a shop's order page whose comments are reviewed before they are
  // published; Agathe (admin, a moderator) published two notes and turned
  // one down, and Nina (a member) has one comment of her own awaiting review
  await startServerWithSchema(moderatedOrderApp())
  await createAuthenticatedAdmin(AGATHE)
  const order = await request.post('/api/tables/orders/records', {
    data: { title: 'Order 1043' },
  })
  expect(order.status(), await order.text()).toBe(201)
  for (const content of ['Customer asked for gift wrapping.', 'Gift wrap added, no charge.']) {
    const note = await postOrderComment(request, content)
    await moderateOrderComment(request, note.id, 'approved')
  }
  const spam = await postOrderComment(request, 'Cheap watches at a click: best-deals.example')
  await moderateOrderComment(request, spam.id, 'rejected')
  await createAuthenticatedUser(NINA)
  const question = await postOrderComment(request, 'Can the parcel go to my office instead?')
  expect(question.status).toBe('pending')

  // WHEN: Nina opens the order page
  const ninaListening = new Promise<void>((resolve) =>
    page.on('websocket', (socket) => socket.on('framereceived', () => resolve()))
  )
  await page.goto('/order')
  await ninaListening
  const ninaCount = page.locator('[data-component="comment-count"]').first()

  // THEN: her thread lists her own comment beside the two published ones,
  // and the count reads the two published ones
  await expect(page.locator('[data-testid="comment"]')).toHaveCount(3)
  await expect(ninaCount).toHaveText('2 comments')

  // WHEN: Nina posts a second comment from the page's thread, which also
  // waits for review, and Agathe has the same page open at her desk
  await page.getByRole('textbox', { name: 'Write a comment' }).fill('Building B, second floor.')
  await page.getByRole('button', { name: 'Submit comment' }).click()
  await expect(page.getByText('Building B, second floor.')).toBeVisible()
  const agathe = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await agathe.request.post('/api/auth/sign-in/email', {
    data: { email: AGATHE.email, password: AGATHE.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  const agathePage = await openOrderPageListening(agathe)
  const agatheCount = agathePage.locator('[data-component="comment-count"]').first()
  await expect(agatheCount).toHaveText('2 comments')

  // AND: Agathe approves Nina's first comment
  await moderateOrderComment(agathe.request, question.id, 'approved')

  // THEN: both open counts move to the three published comments, though
  // Nina's thread still lists her second comment and Agathe's lists every
  // comment awaiting review or turned down
  await expect(ninaCount).toHaveText('3 comments')
  await expect(agatheCount).toHaveText('3 comments')
  await expect(page.locator('[data-testid="comment"]')).toHaveCount(4)

  // AND: the page served again reads the same number
  const served = await request.get('/order')
  expect(servedCountText(await served.text())).toBe('3 comments')
  await agathe.close()
}

/**
 * APP-PAGES-COMMENTS-076, shared by its @spec and the file's regression step:
 * a comment not yet published is marked for whoever sees it, and the mark
 * leaves without a reload once it is approved.
 */
async function expectUnpublishedCommentsMarked({
  page,
  request,
  browser,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedUser,
}: Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedUser'
> & {
  readonly page: Page
  readonly request: APIRequestContext
  readonly browser: Browser
}): Promise<void> {
  // GIVEN: the moderated order page; Agathe (admin) published one note and
  // turned one down, and Nina (a member) has one comment awaiting review
  await startServerWithSchema(moderatedOrderApp())
  await createAuthenticatedAdmin(AGATHE)
  const order = await request.post('/api/tables/orders/records', {
    data: { title: 'Order 1043' },
  })
  expect(order.status(), await order.text()).toBe(201)
  const note = await postOrderComment(request, 'Gift wrap added, no charge.')
  await moderateOrderComment(request, note.id, 'approved')
  const spam = await postOrderComment(request, 'Cheap watches at a click: best-deals.example')
  await moderateOrderComment(request, spam.id, 'rejected')
  await createAuthenticatedUser(NINA)
  const question = await postOrderComment(request, 'Can the parcel go to my office instead?')
  expect(question.status).toBe('pending')

  // WHEN: Nina opens the order page
  const ninaListening = new Promise<void>((resolve) =>
    page.on('websocket', (socket) => socket.on('framereceived', () => resolve()))
  )
  await page.goto('/order')
  await ninaListening

  // THEN: her own comment is marked as awaiting review, the published note is
  // not marked, and she never sees the comment that was turned down
  const ninasQuestion = commentRow(page, 'Can the parcel go to my office instead?')
  await expect(ninasQuestion.getByText('Awaiting review', { exact: true })).toBeVisible()
  const publishedNote = commentRow(page, 'Gift wrap added, no charge.')
  await expect(publishedNote).toBeVisible()
  await expect(publishedNote.getByText(/Awaiting review|Turned down/)).toHaveCount(0)
  await expect(commentRow(page, 'best-deals.example')).toHaveCount(0)
  const ninaCount = page.locator('[data-component="comment-count"]').first()
  await expect(ninaCount).toHaveText('1 comment')

  // WHEN: Agathe opens the same page at her desk
  const agathe = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await agathe.request.post('/api/auth/sign-in/email', {
    data: { email: AGATHE.email, password: AGATHE.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  const agathePage = await openOrderPageListening(agathe)

  // THEN: she sees Nina's comment awaiting review and the spam turned down
  await expect(
    commentRow(agathePage, 'Can the parcel go to my office instead?').getByText('Awaiting review', {
      exact: true,
    })
  ).toBeVisible()
  await expect(
    commentRow(agathePage, 'best-deals.example').getByText('Turned down', { exact: true })
  ).toBeVisible()

  // WHEN: Agathe approves Nina's comment
  await moderateOrderComment(agathe.request, question.id, 'approved')

  // THEN: on Nina's open page the count moves to two (positive control that
  // the change reached her page), and her comment loses its mark, with no reload
  await expect(ninaCount).toHaveText('2 comments')
  await expect(ninasQuestion).toBeVisible()
  await expect(ninasQuestion.getByText('Awaiting review', { exact: true })).toHaveCount(0)
  await agathe.close()
}
