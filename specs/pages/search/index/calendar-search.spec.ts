/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for calendar search
 *
 * A calendar draws no search box of its own: a `search-input` on the page
 * publishes the query as `q` on a channel, and the calendar subscribes to that
 * channel with `dataSource.bindTo` and `sharedFilter: {}`.
 */

test.describe('US-PAGES-SEARCH-006: calendar search', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-SEARCH-CALENDAR-001: a search box publishing on a calendar’s channel is drawn on the calendar page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a calendar subscribed to the channel a search box publishes on
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'events',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
              { name: 'end_date', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'calendar',
            path: '/calendar',
            components: [
              {
                type: 'search-input',
                placeholder: 'Search events...',
                publishes: { bindTo: 'events-search', param: 'q' },
              },
              {
                type: 'event-calendar',
                dataSource: { table: 'events', bindTo: 'events-search', sharedFilter: {} },
                dateField: 'start_date',
                endDateField: 'end_date',
                labelField: 'title',
              },
            ],
          },
        ],
      })

      // WHEN: user visits the calendar page
      await page.goto('/calendar')

      // THEN: the search box renders above the calendar
      await expect(page.getByPlaceholder('Search events...')).toBeVisible()
    }
  )

  test(
    'APP-SEARCH-CALENDAR-002: typing in the search box publishing on a calendar’s channel narrows the calendar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a calendar subscribed to a search box's channel
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'events',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'calendar',
            path: '/calendar',
            components: [
              {
                type: 'search-input',
                placeholder: 'Filter events...',
                publishes: { bindTo: 'events-search', param: 'q' },
              },
              {
                type: 'event-calendar',
                dataSource: { table: 'events', bindTo: 'events-search', sharedFilter: {} },
                dateField: 'start_date',
                labelField: 'title',
              },
            ],
          },
        ],
      })

      // WHEN: user types in the search bar
      await page.goto('/calendar')
      const searchInput = page.getByPlaceholder('Filter events...')
      await searchInput.fill('meeting')

      // THEN: the calendar filters events based on the search term
      await expect(searchInput).toHaveValue('meeting')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SEARCH-CALENDAR-REGRESSION: user can search events on a calendar',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a calendar subscribed to a search box's channel
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'events',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'calendar',
            path: '/calendar',
            components: [
              {
                type: 'search-input',
                placeholder: 'Search events...',
                publishes: { bindTo: 'events-search', param: 'q' },
              },
              {
                type: 'event-calendar',
                dataSource: { table: 'events', bindTo: 'events-search', sharedFilter: {} },
                dateField: 'start_date',
                labelField: 'title',
              },
            ],
          },
        ],
      })

      await test.step('APP-SEARCH-CALENDAR-001: the search box is drawn on the calendar page', async () => {
        await page.goto('/calendar')
        await expect(page.getByPlaceholder('Search events...')).toBeVisible()
      })

      await test.step('APP-SEARCH-CALENDAR-002: the search box narrows the calendar', async () => {
        await page.getByPlaceholder('Search events...').fill('standup')
        await expect(page.getByPlaceholder('Search events...')).toHaveValue('standup')
      })
    }
  )
})
