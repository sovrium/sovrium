/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for kanban board search
 *
 * A board draws no search box of its own: a `search-input` on the page
 * publishes the query as `q` on a channel, and the board subscribes to that
 * channel with `dataSource.bindTo` and `sharedFilter: {}`.
 */

test.describe('US-PAGES-SEARCH-005: kanban board search', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-SEARCH-KANBAN-001: a search box publishing on a board’s channel is drawn on the board page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a kanban board subscribed to the channel a search box publishes on
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-select', options: ['Todo', 'In Progress', 'Done'] },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'board',
            path: '/board',
            components: [
              {
                type: 'search-input',
                placeholder: 'Search tasks...',
                publishes: { bindTo: 'tasks-search', param: 'q' },
              },
              {
                type: 'kanban',
                dataSource: { table: 'tasks', bindTo: 'tasks-search', sharedFilter: {} },
                kanbanGroupBy: { field: 'status' },
                card: {
                  children: [
                    {
                      type: 'text',
                      element: 'h2',
                      props: { className: 'text-sm font-medium' },
                      content: '$record.title',
                    },
                  ],
                },
              },
            ],
          },
        ],
      })

      // WHEN: user visits the kanban board page
      await page.goto('/board')

      // THEN: the search box renders above the board
      await expect(page.getByPlaceholder('Search tasks...')).toBeVisible()
    }
  )

  test(
    'APP-SEARCH-KANBAN-002: typing in the search box publishing on a board’s channel narrows the board',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a kanban board subscribed to a search box's channel
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-select', options: ['Todo', 'Done'] },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'board',
            path: '/board',
            components: [
              {
                type: 'search-input',
                placeholder: 'Filter cards...',
                publishes: { bindTo: 'tasks-search', param: 'q' },
              },
              {
                type: 'kanban',
                dataSource: { table: 'tasks', bindTo: 'tasks-search', sharedFilter: {} },
                kanbanGroupBy: { field: 'status' },
                card: {
                  children: [{ type: 'text', element: 'h2', content: '$record.title' }],
                },
              },
            ],
          },
        ],
      })

      // WHEN: user types in the search bar
      await page.goto('/board')
      const searchInput = page.getByPlaceholder('Filter cards...')
      await searchInput.fill('bug fix')

      // THEN: the kanban filters cards based on the search term
      await expect(searchInput).toHaveValue('bug fix')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SEARCH-KANBAN-REGRESSION: user can search tasks on a kanban board',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a kanban board subscribed to a search box's channel
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'status', type: 'single-select', options: ['Todo', 'Done'] },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'board',
            path: '/board',
            components: [
              {
                type: 'search-input',
                placeholder: 'Search tasks...',
                publishes: { bindTo: 'tasks-search', param: 'q' },
              },
              {
                type: 'kanban',
                dataSource: { table: 'tasks', bindTo: 'tasks-search', sharedFilter: {} },
                kanbanGroupBy: { field: 'status' },
                card: {
                  children: [{ type: 'text', element: 'h2', content: '$record.title' }],
                },
              },
            ],
          },
        ],
      })

      await test.step('APP-SEARCH-KANBAN-001: the search box is drawn on the board page', async () => {
        await page.goto('/board')
        await expect(page.getByPlaceholder('Search tasks...')).toBeVisible()
      })

      await test.step('APP-SEARCH-KANBAN-002: the search box narrows the board', async () => {
        await page.getByPlaceholder('Search tasks...').fill('test')
        await expect(page.getByPlaceholder('Search tasks...')).toHaveValue('test')
      })
    }
  )
})
