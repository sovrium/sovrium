/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Inline Component Search
 *
 * Source: docs/user-stories/as-developer/pages/search/search.md
 * User Stories: US-PAGES-SEARCH-003
 *
 * A data component draws no search box of its own, so its `search` key — `enabled`, `placeholder`,
 * `highlight` and all — is refused at load, naming the replacement: a `search-input` on the page
 * publishing the query as `q` on a channel the component subscribes to. These specs pin that
 * refusal on each component that carried the key, and that the replacement boots.
 */

const ARTICLES = {
  name: 'articles',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'body', type: 'long-text' },
  ],
} as const

const TASKS = {
  name: 'tasks',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'status', type: 'single-select', options: ['todo', 'done'] },
  ],
} as const

const EVENTS = {
  name: 'events',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'start_date', type: 'date' },
  ],
} as const

/**
 * An app whose one page holds `components` — typed `never` because the
 * refusal criteria hand the boot a key the schema no longer has.
 */
const appWith = (tables: readonly unknown[], components: readonly unknown[]) =>
  ({
    name: 'test-app',
    tables,
    pages: [{ id: '1', name: 'p', path: '/p', components }],
  }) as never

/** The replacement: a search box publishing `q` on the channel a grid subscribes to. */
const PUBLISHING_APP = {
  name: 'test-app',
  tables: [
    { ...ARTICLES, permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } },
  ],
  pages: [
    {
      id: '1',
      name: 'p',
      path: '/p',
      components: [
        {
          type: 'search-input',
          placeholder: 'Search articles...',
          publishes: { bindTo: 'articles-search', param: 'q' },
        },
        {
          type: 'table',
          dataSource: { table: 'articles', bindTo: 'articles-search', sharedFilter: {} },
        },
      ],
    },
  ],
} as const

/** The refusal of a component's own search box names the publishing search-input. */
const REFUSAL = /search[\s\S]*search-input/

test.describe('US-PAGES-SEARCH-003: Inline Component Search', () => {
  test(
    'APP-SEARCH-HIGHLIGHT-001: a table declaring its own `search` box (with `highlight`) is refused at load, naming the publishing search-input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a table carrying the in-component search box with highlighting
      // WHEN: the app boots
      // THEN: the boot is refused, naming the `search-input` that replaces it
      await expect(
        startServerWithSchema(
          appWith(
            [ARTICLES],
            [
              {
                type: 'table',
                dataSource: { table: 'articles' },
                search: { enabled: true, highlight: true },
              },
            ]
          )
        )
      ).rejects.toThrow(REFUSAL)
    }
  )

  test(
    'APP-SEARCH-HIGHLIGHT-002: a kanban declaring its own `search` box (with `highlight`) is refused at load, naming the publishing search-input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a board carrying the in-component search box with highlighting
      // WHEN: the app boots
      // THEN: the boot is refused, naming the `search-input` that replaces it
      await expect(
        startServerWithSchema(
          appWith(
            [TASKS],
            [
              {
                type: 'kanban',
                dataSource: { table: 'tasks' },
                kanbanGroupBy: { field: 'status' },
                search: { enabled: true, highlight: true },
              },
            ]
          )
        )
      ).rejects.toThrow(REFUSAL)
    }
  )

  test(
    'APP-SEARCH-HIGHLIGHT-003: a calendar declaring its own `search` box (with `highlight`) is refused at load, naming the publishing search-input',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a calendar carrying the in-component search box with highlighting
      // WHEN: the app boots
      // THEN: the boot is refused, naming the `search-input` that replaces it
      await expect(
        startServerWithSchema(
          appWith(
            [EVENTS],
            [
              {
                type: 'event-calendar',
                dataSource: { table: 'events' },
                dateField: 'start_date',
                search: { enabled: true, highlight: true },
              },
            ]
          )
        )
      ).rejects.toThrow(REFUSAL)
    }
  )

  test(
    'APP-SEARCH-HIGHLIGHT-004: a table subscribed to a search-input publishing on its channel boots and draws the box above it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the replacement — a search box publishing `q` on a channel the
      // table subscribes to
      await startServerWithSchema(PUBLISHING_APP)

      // WHEN: navigating to the page
      await page.goto('/p')

      // THEN: the box renders above the grid
      await expect(page.getByPlaceholder('Search articles...')).toBeVisible()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SEARCH-INLINE-REGRESSION: full workflow regression',
    { tag: '@regression' },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-SEARCH-HIGHLIGHT-001: a table search box is refused', async () => {
        await expect(
          startServerWithSchema(
            appWith(
              [ARTICLES],
              [{ type: 'table', dataSource: { table: 'articles' }, search: { highlight: true } }]
            )
          )
        ).rejects.toThrow(REFUSAL)
      })

      await test.step('APP-SEARCH-HIGHLIGHT-002: a kanban search box is refused', async () => {
        await expect(
          startServerWithSchema(
            appWith(
              [TASKS],
              [
                {
                  type: 'kanban',
                  dataSource: { table: 'tasks' },
                  kanbanGroupBy: { field: 'status' },
                  search: { highlight: true },
                },
              ]
            )
          )
        ).rejects.toThrow(REFUSAL)
      })

      await test.step('APP-SEARCH-HIGHLIGHT-003: a calendar search box is refused', async () => {
        await expect(
          startServerWithSchema(
            appWith(
              [EVENTS],
              [
                {
                  type: 'event-calendar',
                  dataSource: { table: 'events' },
                  dateField: 'start_date',
                  search: { highlight: true },
                },
              ]
            )
          )
        ).rejects.toThrow(REFUSAL)
      })

      await test.step('APP-SEARCH-HIGHLIGHT-004: the publishing search-input boots above the grid', async () => {
        await startServerWithSchema(PUBLISHING_APP)
        await page.goto('/p')
        await expect(page.getByPlaceholder('Search articles...')).toBeVisible()
      })
    }
  )
})
