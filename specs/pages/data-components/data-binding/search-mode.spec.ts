/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * A client book (APP-PAGES-DATA-039). Each sales rep sees only the clients she
 * owns — the table's row-level rule — and `/clients/search` is a search list
 * over the whole table, with no `fields`, so every readable column is read.
 */
const clientBookSearchSchema = {
  name: 'client-book',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'clients',
      fields: [
        { name: 'company', type: 'single-line-text', required: true },
        { name: 'contact_email', type: 'email' },
        { name: 'deal_size', type: 'integer' },
        { name: 'owner_id', type: 'single-line-text' },
      ],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
  pages: [
    {
      name: 'client-search',
      path: '/clients/search',
      meta: { lang: 'en-US', title: 'Find a client', description: 'Search your clients' },
      components: [
        {
          type: 'list',
          props: { id: 'client-search' },
          dataSource: { table: 'clients', mode: 'search', searchFields: ['company'] },
          children: [{ type: 'text', props: { id: 'client-name' }, content: '$record.company' }],
        },
      ],
    },
  ],
} as const

/**
 * Harbor Logistics belongs to the signed-in rep; Northwind Bakery to another
 * rep. Its contact address and deal size appear nowhere else in the app.
 */
const seedClientBook = async (executeQuery: ExecuteQueryFn, ownerId: string): Promise<void> => {
  await executeQuery([
    `INSERT INTO clients (company, contact_email, deal_size, owner_id) VALUES ('Harbor Logistics', 'tom.reyes@harbor.example', 51200, '${ownerId}')`,
    "INSERT INTO clients (company, contact_email, deal_size, owner_id) VALUES ('Northwind Bakery', 'olga.marsh@northwind.example', 96400, 'another-rep')",
  ])
}

/** A search list over the published articles of a help centre, as its author writes it. */
const helpCentreSearchList = {
  type: 'list' as const,
  props: { id: 'article-search' },
  dataSource: {
    table: 'articles',
    mode: 'search' as const,
    searchFields: ['title', 'summary'],
    filter: [{ field: 'status', operator: 'eq' as const, value: 'published' }],
    sort: [{ field: 'title', direction: 'asc' as const }],
    limit: 10,
  },
  listDisplay: {
    emptyMessage: 'No article matches your search',
    itemTemplate: { title: '$record.title', subtitle: '$record.summary' },
  },
}

/** A help centre whose search list sits at `placement` on the page. */
const helpCentreApp = (placement: 'top-level' | 'container' | 'flex-in-container') => {
  const placed =
    placement === 'top-level'
      ? helpCentreSearchList
      : placement === 'container'
        ? { type: 'container' as const, children: [helpCentreSearchList] }
        : {
            type: 'container' as const,
            children: [
              {
                type: 'flex' as const,
                props: { direction: 'column' as const },
                children: [{ type: 'text' as const, content: 'Help centre' }, helpCentreSearchList],
              },
            ],
          }
  return {
    name: 'help-centre',
    tables: [
      {
        name: 'articles',
        fields: [
          { name: 'title', type: 'single-line-text' as const },
          { name: 'summary', type: 'long-text' as const },
          { name: 'status', type: 'single-line-text' as const },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'help',
        path: '/help',
        meta: { lang: 'en-US', title: 'Help centre', description: 'Search the help centre' },
        components: [placed],
      },
    ],
  } as const
}

const seedHelpCentre = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery([
    "INSERT INTO articles (title, summary, status) VALUES ('Exporting invoices', 'Download every invoice of a period as CSV', 'published')",
    "INSERT INTO articles (title, summary, status) VALUES ('Inviting a teammate', 'Send an invitation from the members page', 'published')",
    "INSERT INTO articles (title, summary, status) VALUES ('Closing an account', 'What happens to your data when you leave', 'published')",
    "INSERT INTO articles (title, summary, status) VALUES ('Draft: refunds policy', 'Not ready for readers', 'draft')",
  ])
}

/** Open the help page and read the search list the way a visitor does. */
const expectSearchListWorks = async (page: Page): Promise<void> => {
  await page.goto('/help')
  const list = page.locator('#article-search')

  // THEN: the list draws its own search box
  const searchBox = list.getByRole('searchbox')
  await expect(searchBox).toBeVisible()

  // AND: the published articles, in title order, without the draft
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await expect(list.getByText('Closing an account')).toBeVisible()
  await expect(list.getByText('Draft: refunds policy')).toHaveCount(0)

  // WHEN: the visitor types part of a title
  await searchBox.fill('invoice')

  // THEN: only the matching article remains
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list.getByText('Exporting invoices')).toBeVisible()
}

/**
 * What was said to a customer, in two languages, drawn twice from one template
 * (`-102`): as a plain list, and as a search list. One kind is labelled by a
 * translation key, one has no label.
 */
const contactHistoryRow = {
  itemTemplate: { title: '$record.notes', metadata: [{ field: 'kind' }] },
}

const contactHistoryApp = {
  name: 'contact-history',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { 'kind.call': 'Phone call' },
      fr: { 'kind.call': 'Appel téléphonique' },
    },
  },
  tables: [
    {
      name: 'activities',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'notes', type: 'single-line-text' },
        {
          name: 'kind',
          type: 'single-select',
          options: [{ value: 'call', label: '$t:kind.call' }, { value: 'Site visit' }],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'history',
      path: '/history',
      meta: { title: 'History', description: 'What was said to the customer' },
      components: [
        {
          type: 'list',
          props: { id: 'latest' },
          dataSource: { table: 'activities' },
          listDisplay: contactHistoryRow,
        },
        {
          type: 'list',
          props: { id: 'history-search' },
          dataSource: { table: 'activities', mode: 'search', searchFields: ['notes'] },
          listDisplay: contactHistoryRow,
        },
      ],
    },
  ],
} as const

/**
 * E2E Tests for Search Integration
 *
 * Source: docs/user-stories/as-developer/pages/data-binding.md
 * User Story: US-PAGES-DATA-005
 */

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-005: Search Integration', () => {
  test(
    'APP-PAGES-DATA-019: mode search enables search input rendering',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a list with dataSource in search mode
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'content', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'search-posts',
            path: '/search',
            meta: { lang: 'en-US', title: 'Search', description: 'Search posts' },
            components: [
              {
                type: 'list',
                props: { id: 'search-list' },
                dataSource: {
                  table: 'posts',
                  mode: 'search',
                  searchFields: ['title', 'content'],
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, content) VALUES ('TypeScript Guide', 'Learn TypeScript basics')",
        "INSERT INTO posts (title, content) VALUES ('React Tutorial', 'Build React apps')",
        "INSERT INTO posts (title, content) VALUES ('Effect Guide', 'Functional programming guide')",
      ])

      // WHEN: navigating to the search page
      await page.goto('/search')

      // THEN: a search input should be rendered and functional
      const searchInput = page.locator(
        '#search-list input[type="search"], #search-list input[type="text"], [data-search-input]'
      )
      await expect(searchInput).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-020: searchFields defines which fields are searched',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a search configured to only search the title field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'content', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'search-posts',
            path: '/search',
            meta: { lang: 'en-US', title: 'Search', description: 'Search posts' },
            components: [
              {
                type: 'list',
                props: { id: 'search-list' },
                dataSource: {
                  table: 'posts',
                  mode: 'search',
                  searchFields: ['title'],
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title, content) VALUES ('TypeScript Guide', 'Learn TypeScript basics')",
        "INSERT INTO posts (title, content) VALUES ('React Tutorial', 'Build React apps')",
        "INSERT INTO posts (title, content) VALUES ('Effect Guide', 'Functional programming guide')",
        "INSERT INTO posts (title, content) VALUES ('Post About Bun', 'Bun runtime overview')",
      ])

      // WHEN: typing a search query that exists in title
      await page.goto('/search')
      const searchInput = page.locator(
        '#search-list input[type="search"], #search-list input[type="text"], [data-search-input]'
      )
      await searchInput.fill('Guide')

      // THEN: results settle on the two titles holding "Guide" once the
      // 250 ms search pause has passed, and every one shown matches
      const items = page.locator('#search-list [id="post-title"]')
      await expect(items).toHaveCount(2)
      const count = await items.count()
      for (let i = 0; i < count; i++) {
        await expect(items.nth(i)).toContainText(/guide/i)
      }
    }
  )

  test(
    'APP-PAGES-DATA-021: a search list applies what the reader types 250 ms after the last keystroke',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a search list over three posts, declaring no pause of its own
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'search-posts',
            path: '/search',
            meta: { lang: 'en-US', title: 'Search', description: 'Search posts' },
            components: [
              {
                type: 'list',
                props: { id: 'search-list' },
                dataSource: {
                  table: 'posts',
                  mode: 'search',
                  searchFields: ['title'],
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO posts (title) VALUES ('TypeScript Guide')",
        "INSERT INTO posts (title) VALUES ('React Tutorial')",
        "INSERT INTO posts (title) VALUES ('Testing Strategies')",
      ])
      await page.goto('/search')
      const searchInput = page.locator('#search-list input[type="search"]')
      const items = page.locator('#search-list [id="post-title"]')
      await expect(items).toHaveCount(3)

      // WHEN: the reader types "React", one letter every 100 ms
      await searchInput.click()
      for (const [index, letter] of [...'React'].entries()) {
        await page.keyboard.press(letter)
        if (index < 4) await page.waitForTimeout(100)
      }

      // THEN: right after the last letter the list is not yet narrowed: no
      // letter was followed by a 250 ms pause
      await expect(items).toHaveCount(3, { timeout: 50 })

      // AND: once the pause has passed, the list shows the one matching post
      await expect(items).toHaveCount(1)
      await expect(items).toHaveText('React Tutorial')
    }
  )

  test(
    'APP-PAGES-DATA-022: limit caps the number of search results',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a search with limit: 5 configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'posts',
            fields: [{ name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'search-posts',
            path: '/search',
            meta: { lang: 'en-US', title: 'Search', description: 'Search posts' },
            components: [
              {
                type: 'list',
                props: { id: 'search-list' },
                dataSource: {
                  table: 'posts',
                  mode: 'search',
                  searchFields: ['title'],
                  limit: 5,
                },
                children: [{ type: 'text', props: { id: 'post-title' }, content: '$record.title' }],
              },
            ],
          },
        ],
      })

      await executeQuery(
        Array.from(
          { length: 10 },
          (_, i) => `INSERT INTO posts (title) VALUES ('Post About Topic ${i + 1}')`
        )
      )

      // WHEN: searching with a broad query
      await page.goto('/search')
      const searchInput = page.locator(
        '#search-list input[type="search"], #search-list input[type="text"], [data-search-input]'
      )
      await searchInput.fill('Post')

      // THEN: no more than 5 results should be rendered
      await page.waitForTimeout(500)
      const items = page.locator('#search-list [id="post-title"]')
      const count = await items.count()
      expect(count).toBeGreaterThan(0)
      expect(count).toBeLessThanOrEqual(5)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 4 @spec tests - covers: search input, field search, debounce, result limit
  // ============================================================================

  test(
    'APP-PAGES-DATA-SEARCH-REGRESSION: user can verify full search integration workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('Setup: Start server with search page', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'posts',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'content', type: 'long-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'search-posts',
              path: '/search',
              meta: {
                lang: 'en-US',
                title: 'Search',
                description: 'Search posts',
              },
              components: [
                {
                  type: 'list',
                  props: { id: 'search-list' },
                  dataSource: {
                    table: 'posts',
                    mode: 'search',
                    searchFields: ['title', 'content'],
                    limit: 5,
                  },
                  children: [
                    {
                      type: 'text',
                      props: { id: 'post-title' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO posts (title, content) VALUES ('TypeScript Guide', 'Learn TypeScript basics')",
          "INSERT INTO posts (title, content) VALUES ('React Tutorial', 'Build React apps')",
          "INSERT INTO posts (title, content) VALUES ('Effect Guide', 'Functional programming guide')",
          "INSERT INTO posts (title, content) VALUES ('Post About Bun', 'Bun runtime overview')",
          "INSERT INTO posts (title, content) VALUES ('Post About Hono', 'Hono framework guide')",
          "INSERT INTO posts (title, content) VALUES ('Post About Testing', 'Testing strategies')",
          "INSERT INTO posts (title, content) VALUES ('Post About CSS', 'CSS styling tips')",
          "INSERT INTO posts (title, content) VALUES ('Post About Drizzle', 'Drizzle ORM guide')",
          "INSERT INTO posts (title, content) VALUES ('Post About Auth', 'Authentication patterns')",
          "INSERT INTO posts (title, content) VALUES ('Post About Deploy', 'Deployment strategies')",
        ])
      })

      await test.step('APP-PAGES-DATA-019: Render search input in search mode', async () => {
        await page.goto('/search')
        const searchInput = page.locator(
          '#search-list input[type="search"], #search-list input[type="text"], [data-search-input]'
        )
        await expect(searchInput).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-020: Filter results by search field', async () => {
        await page.goto('/search')
        const searchInput = page.locator(
          '#search-list input[type="search"], #search-list input[type="text"], [data-search-input]'
        )
        await searchInput.fill('Guide')
        const items = page.locator('#search-list [id="post-title"]')
        // Auto-retrying: settles on the post-filter DOM. Exactly 2 titles contain
        // "Guide" ('TypeScript Guide', 'Effect Guide') — the island requires BOTH a
        // searchFields match AND the rendered child text ($record.title) to contain
        // the query, so content-only matches are excluded and limit: 5 does not bind.
        await expect(items).toHaveCount(2)
        const count = await items.count()
        for (let i = 0; i < count; i++) {
          await expect(items.nth(i)).toContainText(/guide/i)
        }
      })

      await test.step('APP-PAGES-DATA-021: a search list applies what the reader types 250 ms after the last keystroke', async () => {
        await page.goto('/search')
        const searchInput = page.locator('#search-list input[type="search"]')
        const items = page.locator('#search-list [id="post-title"]')
        await expect(items).toHaveCount(5)
        await searchInput.click()
        for (const [index, letter] of [...'React'].entries()) {
          await page.keyboard.press(letter)
          if (index < 4) await page.waitForTimeout(100)
        }
        await expect(items).toHaveCount(5, { timeout: 50 })
        await expect(items).toHaveCount(1)
        await expect(items).toHaveText('React Tutorial')
      })

      await test.step('APP-PAGES-DATA-022: Limit caps search results count', async () => {
        await page.goto('/search')
        const searchInput = page.locator(
          '#search-list input[type="search"], #search-list input[type="text"], [data-search-input]'
        )
        await searchInput.fill('Post')
        await page.waitForTimeout(500)
        const items = page.locator('#search-list [id="post-title"]')
        const count = await items.count()
        expect(count).toBeGreaterThan(0)
        expect(count).toBeLessThanOrEqual(5)
      })

      {
        await test.step('APP-PAGES-DATA-SEARCH-PERMISSION-REGRESSION: a search list carries only the rows each visitor may read', async () => {
          await startServerWithSchema(clientBookSearchSchema, { freshDatabase: true })
          const { user: rep } = await createAuthenticatedMember({
            email: 'nadia.ferreira@example.com',
            password: 'SalesRepPass123!',
            name: 'Nadia Ferreira',
          })
          await seedClientBook(executeQuery, rep.id)
        })

        await test.step('APP-PAGES-DATA-039: a search list hands its island only the rows the row-level rule shows the visitor', async () => {
          const html = await (await page.request.get('/clients/search')).text()
          expect(html).toContain('Harbor Logistics')
          expect(html).not.toContain('Northwind Bakery')
          expect(html).not.toContain('olga.marsh@northwind.example')
        })
      }

      await test.step('APP-PAGES-DATA-051: a search list with a filter, a sort, a limit and an item template works at the top level', async () => {
        await startServerWithSchema(helpCentreApp('top-level'), { freshDatabase: true })
        await seedHelpCentre(executeQuery)
        await expectSearchListWorks(page)
      })

      await test.step('APP-PAGES-DATA-SEARCH-REGRESSION-2: a help centre search list works one and two layout levels down — APP-PAGES-DATA-052: inside a container, the search list draws its box and its rows', async () => {
        await startServerWithSchema(helpCentreApp('container'), { freshDatabase: true })
        await seedHelpCentre(executeQuery)
        await expectSearchListWorks(page)
      })

      await test.step('APP-PAGES-DATA-053: inside a flex inside a container, the search list draws its box and its rows', async () => {
        await startServerWithSchema(helpCentreApp('flex-in-container'), { freshDatabase: true })
        await seedHelpCentre(executeQuery)
        await expectSearchListWorks(page)
      })

      await test.step('APP-PAGES-DATA-102: a metadata entry on a select field prints the option label in the page language in a search list, before and after a search', async () => {
        await startServerWithSchema(contactHistoryApp, { freshDatabase: true })
        await executeQuery(
          "INSERT INTO activities (notes, kind) VALUES ('Asked for a second quote', 'call')"
        )
        const kind = page.locator('#history-search [data-list-meta="kind"]')
        for (const [path, call] of [
          ['/en/history', 'Phone call'],
          ['/fr/history', 'Appel téléphonique'],
        ] as const) {
          await page.goto(path)
          await expect(kind).toHaveText(call)
          await page.locator('#history-search').getByRole('searchbox').fill('second quote')
          await expect(kind).toHaveText(call)
        }
      })
    }
  )

  // ── Search over a row-scoped table (US-PAGES-DATA-COMPONENTS-DATA-BINDING-005) ──
  //
  // A search list hands every matching row to its island inside the page
  // (`data-island-props`) so the island can filter as the visitor types. Every
  // row in that payload is in the HTML whatever the island draws, so the rows
  // must be the ones the records API would answer the same visitor: those the
  // row-level rule shows her.

  test(
    'APP-PAGES-DATA-039: a search list hands its island only the rows the row-level rule shows the visitor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a client book where each sales rep sees only the clients she owns,
      // and a search page over it
      await startServerWithSchema(clientBookSearchSchema)
      const { user: rep } = await createAuthenticatedMember({
        email: 'nadia.ferreira@example.com',
        password: 'SalesRepPass123!',
        name: 'Nadia Ferreira',
      })
      await seedClientBook(executeQuery, rep.id)

      // WHEN: she opens the search page
      const response = await page.request.get('/clients/search')
      const html = await response.text()

      // THEN: the records API answers her one client...
      const api = await page.request.get('/api/tables/clients/records')
      expect(api.status()).toBe(200)
      const body = (await api.json()) as {
        readonly records: ReadonlyArray<{ readonly fields: { readonly company: string } }>
      }
      expect(body.records.map((r) => r.fields.company)).toEqual(['Harbor Logistics'])

      // AND: the page renders and carries that client to its island
      expect(response.status()).toBe(200)
      expect(html).toContain('Harbor Logistics')

      // AND: nothing of the other rep's client is in the page
      expect(html).not.toContain('Northwind Bakery')
      expect(html).not.toContain('olga.marsh@northwind.example')
      expect(html).not.toContain('96400')
    }
  )

  // ── A search list wherever it is placed (US-PAGES-DATA-COMPONENTS-DATA-BINDING-005) ──
  //
  // A search list with a filter, a sort, a limit and an item template draws its search box, its
  // rows or its empty message wherever it is placed: at the top level of the page, or any number of
  // layout containers down.

  test(
    'APP-PAGES-DATA-051: a search list with a filter, a sort, a limit and an item template draws its search box and its rows at the top level of a page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a help centre whose search list is a top-level component
      await startServerWithSchema(helpCentreApp('top-level'))
      await seedHelpCentre(executeQuery)

      // WHEN: the visitor opens the page and searches
      // THEN: the list draws its search box and its published rows, and narrows them as she types
      await expectSearchListWorks(page)
    }
  )

  test(
    'APP-PAGES-DATA-052: the same search list placed inside a container draws its search box and its rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a help centre whose search list sits inside a container
      await startServerWithSchema(helpCentreApp('container'))
      await seedHelpCentre(executeQuery)

      // WHEN: the visitor opens the page and searches
      // THEN: the list draws its search box and its published rows, and narrows them as she types
      await expectSearchListWorks(page)
    }
  )

  test(
    'APP-PAGES-DATA-053: the same search list two layout levels down, inside a flex inside a container, draws its search box and its rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a help centre whose search list sits in a flex column inside a container
      await startServerWithSchema(helpCentreApp('flex-in-container'))
      await seedHelpCentre(executeQuery)

      // WHEN: the visitor opens the page and searches
      // THEN: the list draws its search box and its published rows, and narrows them as she types
      await expectSearchListWorks(page)
    }
  )

  // ── A select in a search list's metadata (US-PAGES-DATA-COMPONENTS-DATA-BINDING-005) ──
  //
  // A list prints an option's label in its rows' metadata, and the same list in search mode prints
  // the same label.

  test(
    'APP-PAGES-DATA-102: a metadata entry on a select field prints the option label in the page language in a search list, as in any other list, before and after a search',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a history in English and French holding a call, whose option is
      // labelled by a translation key, and a site visit, whose option has no label
      await startServerWithSchema(contactHistoryApp)
      await executeQuery([
        "INSERT INTO activities (notes, kind) VALUES ('Asked for a second quote', 'call')",
        "INSERT INTO activities (notes, kind) VALUES ('Measured the south roof', 'Site visit')",
      ])
      const kindIn = (list: string, notes: string) =>
        page
          .locator(list)
          .getByRole('listitem')
          .filter({ hasText: notes })
          .locator('[data-list-meta="kind"]')

      for (const { path, call } of [
        { path: '/en/history', call: 'Phone call' },
        { path: '/fr/history', call: 'Appel téléphonique' },
      ]) {
        // WHEN: the reader opens the history in this language
        await page.goto(path)

        // THEN (control): the plain list reads the call by its label, and the
        // search list reads a kind that has no label as its value
        await expect(kindIn('#latest', 'Asked for a second quote')).toHaveText(call)
        await expect(kindIn('#history-search', 'Measured the south roof')).toHaveText('Site visit')

        // THEN: the search list reads the call by the same label
        await expect(kindIn('#history-search', 'Asked for a second quote')).toHaveText(call)

        // WHEN: she searches for it
        await page.locator('#history-search').getByRole('searchbox').fill('second quote')

        // THEN: the one row that is left still reads by its label
        await expect(page.locator('#history-search').getByRole('listitem')).toHaveCount(1)
        await expect(kindIn('#history-search', 'Asked for a second quote')).toHaveText(call)
      }
    }
  )
})
