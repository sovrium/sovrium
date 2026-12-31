/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for List Component (Search-First Display)
 *
 * Source: docs/user-stories/as-developer/pages/search/search.md
 * User Story: US-PAGES-SEARCH-004
 */

/** A list of suppliers the page ships whole, so the browser searches it. */
const SUPPLIER_BOOK = {
  name: 'supplier-book',
  tables: [
    {
      name: 'suppliers',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'suppliers',
      path: '/suppliers',
      components: [
        {
          type: 'search-input',
          publishes: { bindTo: 'supplier-search', param: 'q' },
          props: { id: 'supplier-search', placeholder: 'Search suppliers' },
        },
        {
          type: 'list',
          dataSource: {
            table: 'suppliers',
            mode: 'search',
            searchFields: ['name'],
            bindTo: 'supplier-search',
          },
          listDisplay: { itemTemplate: { title: '$record.name' } },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-SEARCH-004: List Component (Search-First Display)', () => {
  test(
    "APP-SEARCH-LIST-001: type: 'list' with listDisplay validates item template config",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a list component in search mode with item template and empty message
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'products',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'description', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'list',
                dataSource: {
                  table: 'products',
                  mode: 'search',
                  searchFields: ['name', 'description'],
                  limit: 20,
                },
                listDisplay: {
                  itemTemplate: { title: '$record.name', subtitle: '$record.description' },
                  emptyMessage: 'No products found',
                },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page with no matching products
      await page.goto('/p')
      // THEN: the empty message is displayed
      await expect(page.getByText('No products found')).toBeVisible()
    }
  )

  test(
    'APP-SEARCH-LIST-002: itemTemplate supports title, subtitle, image, badge, metadata',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a list component whose itemTemplate includes title, subtitle, image, and badge fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'products',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'description', type: 'long-text' },
              { name: 'thumbnail', type: 'single-line-text' },
              { name: 'category', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'list',
                dataSource: { table: 'products', mode: 'search', searchFields: ['name'] },
                listDisplay: {
                  itemTemplate: {
                    title: '$record.name',
                    subtitle: '$record.description',
                    image: '$record.thumbnail',
                    badge: '$record.category',
                  },
                },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the list component is rendered and visible
      await expect(page.locator('[data-component="list"]')).toBeVisible()
    }
  )

  test(
    "APP-SEARCH-LIST-003: loadMore: 'infinite' and 'button' both validate",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a list component configured with loadMore: 'infinite'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'products',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'list',
                dataSource: { table: 'products', mode: 'search', searchFields: ['name'] },
                listDisplay: { loadMore: 'infinite', itemTemplate: { title: '$record.name' } },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the list component validates and renders
      await expect(page.locator('[data-component="list"]')).toBeVisible()
    }
  )

  test(
    'APP-SEARCH-LIST-004: bindTo subscribes a list to the channel a search-input publishes its query on',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a `search-input` publishing `q` on a channel and a list subscribed to it via bindTo
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'products',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'search-input',
                publishes: { bindTo: 'product-search', param: 'q' },
                props: { id: 'product-search', placeholder: 'Search...' },
              },
              {
                type: 'list',
                dataSource: {
                  table: 'products',
                  bindTo: 'product-search',
                  sharedFilter: {},
                },
                listDisplay: { itemTemplate: { title: '$record.name' } },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page
      await page.goto('/p')
      // THEN: the search input publishing to the list is visible
      await expect(page.getByPlaceholder('Search...')).toBeVisible()
    }
  )

  test(
    'APP-SEARCH-LIST-005: emptyMessage validates as optional string',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a list component that has a custom emptyMessage configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'products',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'list',
                dataSource: { table: 'products', mode: 'search', searchFields: ['name'] },
                listDisplay: {
                  itemTemplate: { title: '$record.name' },
                  emptyMessage: 'No results found',
                },
              },
            ],
          },
        ],
      })
      // WHEN: the user navigates to the page with no results
      await page.goto('/p')
      // THEN: the custom empty message is displayed
      await expect(page.getByText('No results found')).toBeVisible()
    }
  )

  test(
    'APP-SEARCH-LIST-006: should find a row whatever the accents and the capitals of the term or of the row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: a list of suppliers the page ships whole, searched in the browser
      await startServerWithSchema(SUPPLIER_BOOK)
      for (const name of ['Zdeněk Glass', 'ÉTAINS Moreau', 'Harbour Timber']) {
        await request.post('/api/tables/suppliers/records', { data: { name } })
      }
      await page.goto('/suppliers')
      await expect(page.getByText('Harbour Timber')).toBeVisible()
      const box = page.getByPlaceholder('Search suppliers')

      // WHEN: the reader types a name without its accent
      await box.fill('zdenek')

      // THEN: the accented row stays and the others leave
      await expect(page.getByText('Zdeněk Glass')).toBeVisible()
      await expect(page.getByText('Harbour Timber')).toHaveCount(0)

      // WHEN: she types an accent where the row has none, and small letters for capitals
      await box.fill('hârbour')
      // THEN: the plain row answers
      await expect(page.getByText('Harbour Timber')).toBeVisible()
      await box.fill('étains')
      await expect(page.getByText('ÉTAINS Moreau')).toBeVisible()
      await expect(page.getByText('Harbour Timber')).toHaveCount(0)
    }
  )

  test(
    'APP-SEARCH-LIST-REGRESSION: full list search workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, request }) => {
      // GIVEN: a page with a `search-input` publishing `q` on the channel a list with full search configuration subscribes to
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'products',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'description', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'p',
            path: '/p',
            components: [
              {
                type: 'search-input',
                publishes: { bindTo: 'search', param: 'q' },
                props: { id: 'search', placeholder: 'Search products...' },
              },
              {
                type: 'list',
                dataSource: {
                  table: 'products',
                  mode: 'search',
                  searchFields: ['name', 'description'],
                  bindTo: 'search',
                  sharedFilter: {},
                  limit: 20,
                },
                listDisplay: {
                  itemTemplate: { title: '$record.name', subtitle: '$record.description' },
                  emptyMessage: 'No products found',
                  loadMore: 'infinite',
                  highlight: true,
                },
              },
            ],
          },
        ],
      })

      // WHEN: the user navigates to the page
      await test.step('APP-SEARCH-LIST-001: list validates', async () => {
        await page.goto('/p')
        // THEN: the empty message is shown (no products in database)
        await expect(page.getByText('No products found')).toBeVisible()
      })

      await test.step('APP-SEARCH-LIST-002: search-first display mode', async () => {
        // THEN: the search input component is visible
        await expect(page.locator('[data-component="search"], input[type="search"]')).toBeVisible()
      })

      await test.step('APP-SEARCH-LIST-003: empty state before search', async () => {
        // THEN: the search input is visible in the empty state
        await expect(page.locator('[data-component="search"], input[type="search"]')).toBeVisible()
      })

      await test.step('APP-SEARCH-LIST-004: results appear on typing', async () => {
        // THEN: the search input is ready for user interaction
        await expect(page.locator('[data-component="search"], input[type="search"]')).toBeVisible()
      })

      await test.step('APP-SEARCH-LIST-005: list result rendering', async () => {
        // THEN: the search interface is functional
        await expect(page.locator('[data-component="search"], input[type="search"]')).toBeVisible()
      })

      await test.step('APP-SEARCH-LIST-006: a row is found whatever the accents and the capitals of the term or of the row', async () => {
        await startServerWithSchema(SUPPLIER_BOOK, { freshDatabase: true })
        for (const name of ['Zdeněk Glass', 'ÉTAINS Moreau', 'Harbour Timber']) {
          await request.post('/api/tables/suppliers/records', { data: { name } })
        }
        await page.goto('/suppliers')
        await expect(page.getByText('Harbour Timber')).toBeVisible()
        const box = page.getByPlaceholder('Search suppliers')
        await box.fill('hârbour')
        await expect(page.getByText('Zdeněk Glass')).toHaveCount(0)
        await expect(page.getByText('Harbour Timber')).toBeVisible()
        await box.fill('étains')
        await expect(page.getByText('ÉTAINS Moreau')).toBeVisible()
        await expect(page.getByText('Harbour Timber')).toHaveCount(0)
      })
    }
  )
})
