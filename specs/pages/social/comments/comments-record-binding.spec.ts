/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for **comments on a page bound to a single record through
 * `dataSource`** — the second single-record binding.
 *
 * Source: src/presentation/render/registry/social-components-helpers.ts
 * Source story: docs/user-stories/as-developer/pages/social/comments.md
 *   → US-PAGES-SOCIAL-COMMENTS-RECORD-BINDING
 *
 * A page can bind itself to one record in two ways: `collection` (slug-matched)
 * or a page-level `dataSource: { table, mode: 'single', param }`
 * (`src/domain/models/app/pages/page.ts`). The `comments` schema says its
 * `recordId` is "auto-resolved to $record.id by default"
 * (`component-types/specialty/comments.ts`), on both. APP-PAGES-COMMENTS-002 covers the
 * `collection` page; this file covers the `dataSource` one, for the thread and for the count
 * (`display: 'count'`).
 *
 * VACUITY: the empty state and a zero count are exactly what a record with no
 * comments would show, so asserting them absent proves nothing on its own. Every
 * test therefore carries TWO controls on the same booted app — the API is read
 * back so the comments are known to exist, and a `collection`-bound page over
 * the SAME table and record is asserted to resolve. The subject and the control
 * differ in ONE thing: which single-record binding the page declares.
 */

const MEMBER = {
  email: 'reader@example.com',
  password: 'SecurePass123!',
  name: 'Reader',
} as const

const ITEMS_TABLE = {
  id: 1,
  name: 'items',
  permissions: {
    read: 'all' as const,
    create: ['admin', 'member'] as const,
    comment: ['admin', 'member'] as const,
  },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'slug', type: 'single-line-text' as const },
  ],
}

/**
 * One app carrying both single-record bindings over the same table.
 *
 * `/items/:id` is the SUBJECT — the page-level `dataSource` binding under test.
 * `/c/:slug` is the CONTROL — the `collection` binding whose auto-resolution APP-PAGES-COMMENTS-002
 * covers. Booting both together is what makes a failure attributable to the binding rather than to
 * the table, the permissions, the seeded comments or the island runtime.
 */
const bothBindingsApp = {
  name: 'comments-record-binding',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [ITEMS_TABLE],
  pages: [
    {
      name: 'item-detail',
      path: '/items/:id',
      meta: { lang: 'en-US', title: 'Item', description: 'Item detail' },
      dataSource: { table: 'items', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, content: '$record.title', props: { id: 'detail-title' } },
        {
          type: 'comments' as const,
          table: 'items',
          limit: 5,
          sort: 'newest' as const,
          paginationStyle: 'loadMore' as const,
          props: { id: 'detail-thread' },
        },
        {
          type: 'comments' as const,
          display: 'count' as const,
          table: 'items',
          props: { id: 'detail-count' },
        },
      ],
    },
    {
      name: 'item-page',
      path: '/c/:slug',
      meta: { lang: 'en-US', title: 'Item', description: 'Item page' },
      collection: { table: 'items', slugField: 'slug' },
      components: [
        { type: 'text' as const, content: '$record.title', props: { id: 'collection-title' } },
        {
          type: 'comments' as const,
          table: 'items',
          limit: 5,
          sort: 'newest' as const,
          paginationStyle: 'loadMore' as const,
          props: { id: 'collection-thread' },
        },
      ],
    },
  ],
  // `as const` on the WHOLE object, not on its leaves: `auth.strategies` decodes
  // to a non-empty READONLY TUPLE, and a plain array literal — however precisely
  // its members are typed — provides "no match for required element at position
  // 0". The annotation has to reach the array itself.
} as const

const SEED_ITEMS = [
  "INSERT INTO items (title, slug) VALUES ('Cafetière italienne', 'cafetiere-italienne')",
  "INSERT INTO items (title, slug) VALUES ('Moulin à café', 'moulin-a-cafe')",
]

/** The five comments that belong to record 1, in posting order. */
const RECORD_ONE_COMMENTS = [
  'Elle chauffe vite.',
  'Le joint tient bien.',
  'Bon rapport qualité prix.',
  'Un peu lourde à laver.',
  'Je la recommande.',
]

/** The one comment that belongs to record 2 — it must never appear on record 1. */
const RECORD_TWO_COMMENT = 'Mouture régulière.'

/**
 * The `collection` page again, this time naming its record EXPLICITLY with a
 * `$record.id` reference in `recordId` (`-004`) — the spelling `text`, `link`,
 * `image` and a button's `inputData` already resolve on the same page. A plain
 * page with a literal `recordId` is the control that must render as before.
 */
const explicitRecordIdApp = {
  name: 'comments-explicit-record-id',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [ITEMS_TABLE],
  pages: [
    {
      name: 'item-page',
      path: '/c/:slug',
      meta: { lang: 'en-US', title: 'Item', description: 'Item page' },
      collection: { table: 'items', slugField: 'slug' },
      components: [
        { type: 'text' as const, content: '$record.title', props: { id: 'collection-title' } },
        {
          type: 'comments' as const,
          table: 'items',
          recordId: '$record.id',
          limit: 5,
          sort: 'newest' as const,
          props: { id: 'explicit-thread', placeholder: 'Share your thoughts...' },
        },
        {
          type: 'comments' as const,
          display: 'count' as const,
          table: 'items',
          recordId: '$record.id',
          props: { id: 'explicit-count' },
        },
      ],
    },
    {
      name: 'featured',
      path: '/featured',
      meta: { lang: 'en-US', title: 'Featured', description: 'Featured item' },
      components: [
        {
          type: 'comments' as const,
          table: 'items',
          recordId: '1',
          limit: 5,
          props: { id: 'featured-thread' },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-SOCIAL-COMMENTS-RECORD-BINDING: Comments Record Binding', () => {
  test(
    'APP-PAGES-COMMENTS-BIND-001: a comments component on a dataSource single page resolves the bound record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: one app whose two pages bind to the same record two different ways
      await startServerWithSchema(bothBindingsApp)
      await createAuthenticatedMember(MEMBER)
      await executeQuery([...SEED_ITEMS])

      // THEN (control): the `collection` binding resolves the record for its
      // comments component — the auto-resolution the schema documents works here
      await page.goto('/c/cafetiere-italienne')
      await expect(page.locator('#collection-title')).toContainText('Cafetière italienne')
      await expect(page.locator('#collection-thread')).toHaveAttribute(
        'data-comments-record-id',
        '1'
      )

      // WHEN: the reader opens the same record through the `dataSource` binding
      await page.goto('/items/1')

      // THEN (control): the page itself resolved the record — `$record.title`
      // renders, so the binding is live
      await expect(page.locator('#detail-title')).toContainText('Cafetière italienne')

      // THEN: the comments component resolves the SAME record id
      await expect(page.locator('#detail-thread')).toHaveAttribute('data-comments-record-id', '1')

      // AND: with a table and a record it emits its hydration island, so a fetch
      // can happen at all
      await expect(page.locator('#detail-thread')).toHaveAttribute('data-island', 'comments')
    }
  )

  test(
    'APP-PAGES-COMMENTS-BIND-002: the thread lists the bound record’s comments and only that record’s',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: five comments on record 1 and one on record 2, so a thread that
      // ignored the binding and listed the table would show six
      await startServerWithSchema(bothBindingsApp)
      await createAuthenticatedMember(MEMBER)
      await executeQuery([...SEED_ITEMS])
      for (const content of RECORD_ONE_COMMENTS) {
        const posted = await request.post('/api/tables/items/records/1/comments', {
          data: { content },
        })
        expect(posted.status()).toBe(201)
      }
      await request.post('/api/tables/items/records/2/comments', {
        data: { content: RECORD_TWO_COMMENT },
      })

      // THEN (control): the API holds the five comments the page must show, so an
      // empty thread below cannot be blamed on a record with nothing on it
      const listed = await request.get('/api/tables/items/records/1/comments')
      expect(listed.status()).toBe(200)
      expect(((await listed.json()) as { comments: unknown[] }).comments).toHaveLength(5)

      // WHEN: the reader opens the record through the `dataSource` binding
      await page.goto('/items/1')

      // THEN: the thread lists them rather than the empty state
      await expect(page.locator('#detail-thread [data-comment-id]')).toHaveCount(5)
      await expect(page.locator('#detail-thread [data-comments-empty-state]')).toHaveCount(0)

      // AND: the comments read are the ones written on THIS record
      await expect(page.locator('#detail-thread')).toContainText('Elle chauffe vite.')
      await expect(page.locator('#detail-thread')).toContainText('Je la recommande.')

      // AND: the neighbouring record's comment stays on its own record
      await expect(page.locator('#detail-thread')).not.toContainText(RECORD_TWO_COMMENT)
    }
  )

  test(
    'APP-PAGES-COMMENTS-BIND-003: the count display reports the bound record’s total, not zero',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: five comments on record 1
      await startServerWithSchema(bothBindingsApp)
      await createAuthenticatedMember(MEMBER)
      await executeQuery([...SEED_ITEMS])
      for (const content of RECORD_ONE_COMMENTS) {
        await request.post('/api/tables/items/records/1/comments', { data: { content } })
      }

      // THEN (control): five comments really are stored against record 1
      const listed = await request.get('/api/tables/items/records/1/comments')
      expect(((await listed.json()) as { comments: unknown[] }).comments).toHaveLength(5)

      // WHEN: the reader opens the record through the `dataSource` binding
      await page.goto('/items/1')

      // THEN: the counter resolves the record and reports its total
      await expect(page.locator('#detail-count')).toHaveAttribute(
        'data-comment-count-record-id',
        '1'
      )
      await expect(page.locator('#detail-count')).toHaveText('5 comments')
    }
  )

  test(
    'APP-PAGES-COMMENTS-BIND-004: a comments component naming its record as $record.id on a collection page resolves the row, and its composer posts to that row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a collection page whose thread and counter both name their
      // record as `$record.id`, and two items, the second one with two comments
      await startServerWithSchema(explicitRecordIdApp)
      await createAuthenticatedMember(MEMBER)
      await executeQuery([...SEED_ITEMS])
      for (const content of ['Mouture régulière.', 'Un peu bruyant.']) {
        const posted = await request.post('/api/tables/items/records/2/comments', {
          data: { content },
        })
        expect(posted.status()).toBe(201)
      }

      // WHEN: the reader opens the second item's page
      await page.goto('/c/moulin-a-cafe')

      // THEN (control): the page resolved its record — `$record.title` renders
      await expect(page.locator('#collection-title')).toContainText('Moulin à café')

      // THEN: the thread carries the row's id, never the literal reference
      await expect(page.locator('#explicit-thread')).toHaveAttribute('data-comments-record-id', '2')
      await expect(page.locator('#explicit-thread [data-comment-id]')).toHaveCount(2)

      // AND: the counter carries the row's id and reports its total
      await expect(page.locator('#explicit-count')).toHaveAttribute(
        'data-comment-count-record-id',
        '2'
      )
      await expect(page.locator('#explicit-count')).toHaveText('2 comments')

      // WHEN: the reader posts from the thread's composer
      await page
        .locator('#explicit-thread')
        .getByPlaceholder('Share your thoughts...')
        .fill('Le réglage fin est précis.')
      await page
        .locator('#explicit-thread')
        .getByRole('button', { name: /submit|post|comment/i })
        .click()

      // THEN: the comment is stored against the second item
      await expect
        .poll(async () => {
          const listed = await request.get('/api/tables/items/records/2/comments')
          return ((await listed.json()) as { comments: { content: string }[] }).comments.map(
            (c) => c.content
          )
        })
        .toContain('Le réglage fin est précis.')

      // AND (control): a plain page naming its record literally renders as before
      await page.goto('/featured')
      await expect(page.locator('#featured-thread')).toHaveAttribute('data-comments-record-id', '1')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-PAGES-COMMENTS-BIND-REGRESSION: a reader opens a record detail page and finds that record’s comments and count',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, request, executeQuery, createAuthenticatedMember }) => {
      await startServerWithSchema(bothBindingsApp)
      await createAuthenticatedMember(MEMBER)
      await executeQuery([...SEED_ITEMS])
      for (const content of RECORD_ONE_COMMENTS) {
        await request.post('/api/tables/items/records/1/comments', { data: { content } })
      }
      await request.post('/api/tables/items/records/2/comments', {
        data: { content: RECORD_TWO_COMMENT },
      })

      await test.step('APP-PAGES-COMMENTS-BIND-001: a comments component on a dataSource single page resolves the bound record', async () => {
        await page.goto('/c/cafetiere-italienne')
        await expect(page.locator('#collection-thread')).toHaveAttribute(
          'data-comments-record-id',
          '1'
        )

        await page.goto('/items/1')
        await expect(page.locator('#detail-title')).toContainText('Cafetière italienne')
        await expect(page.locator('#detail-thread')).toHaveAttribute('data-comments-record-id', '1')
        await expect(page.locator('#detail-thread')).toHaveAttribute('data-island', 'comments')
      })

      await test.step('APP-PAGES-COMMENTS-BIND-002: the thread lists the bound record’s comments and only that record’s', async () => {
        const listed = await request.get('/api/tables/items/records/1/comments')
        expect(((await listed.json()) as { comments: unknown[] }).comments).toHaveLength(5)
        await expect(page.locator('#detail-thread [data-comment-id]')).toHaveCount(5)
        await expect(page.locator('#detail-thread [data-comments-empty-state]')).toHaveCount(0)
        await expect(page.locator('#detail-thread')).not.toContainText(RECORD_TWO_COMMENT)
      })

      await test.step('APP-PAGES-COMMENTS-BIND-003: the count display reports the bound record’s total, not zero', async () => {
        await expect(page.locator('#detail-count')).toHaveText('5 comments')
      })

      await test.step('APP-PAGES-COMMENTS-BIND-004: an explicit $record.id resolves the row, and the composer posts to it', async () => {
        await startServerWithSchema(explicitRecordIdApp, { freshDatabase: true })
        await createAuthenticatedMember(MEMBER)
        await executeQuery([...SEED_ITEMS])
        for (const content of ['Mouture régulière.', 'Un peu bruyant.']) {
          await request.post('/api/tables/items/records/2/comments', { data: { content } })
        }
        await page.goto('/c/moulin-a-cafe')
        await expect(page.locator('#explicit-thread')).toHaveAttribute(
          'data-comments-record-id',
          '2'
        )
        await expect(page.locator('#explicit-count')).toHaveText('2 comments')
        await page
          .locator('#explicit-thread')
          .getByPlaceholder('Share your thoughts...')
          .fill('Le réglage fin est précis.')
        await page
          .locator('#explicit-thread')
          .getByRole('button', { name: /submit|post|comment/i })
          .click()
        await expect
          .poll(async () => {
            const listed = await request.get('/api/tables/items/records/2/comments')
            return ((await listed.json()) as { comments: { content: string }[] }).comments.map(
              (c) => c.content
            )
          })
          .toContain('Le réglage fin est précis.')
      })
    }
  )
})
