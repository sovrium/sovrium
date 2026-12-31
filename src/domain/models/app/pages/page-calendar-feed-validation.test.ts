/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validatePageCalendarFeeds } from './page-calendar-feed-validation'

const subscribe = { type: 'calendarFeed', table: 'meetings' }

const configWith = (components: readonly unknown[], feed = true) => ({
  tables: [
    {
      id: 1,
      name: 'meetings',
      fields: [],
      ...(feed ? { calendarFeed: { start: 'starts_at', title: 'title' } } : {}),
    },
  ],
  pages: [{ name: 'home', path: '/', components }],
})

describe('validatePageCalendarFeeds', () => {
  test('accepts a button naming a table with a feed', () => {
    expect(validatePageCalendarFeeds(configWith([{ type: 'button', action: subscribe }]))).toEqual(
      []
    )
  })

  test('refuses a button naming a table without a feed, naming the table', () => {
    const [refusal] = validatePageCalendarFeeds(
      configWith([{ type: 'button', action: subscribe }], false)
    )
    expect(refusal).toContain("Page 'home': components[0].action")
    expect(refusal).toContain("names table 'meetings', which declares no calendarFeed")
  })

  test('finds a button nested in a container', () => {
    const nested = [{ type: 'card', children: [{ type: 'button', action: subscribe }] }]
    expect(validatePageCalendarFeeds(configWith(nested, false))).toHaveLength(1)
  })

  test('refuses the action on a menu item, which nothing runs', () => {
    const menu = [{ type: 'dropdown-menu', menuItems: [{ label: 'Subscribe', action: subscribe }] }]
    const [refusal] = validatePageCalendarFeeds(configWith(menu))
    expect(refusal).toContain('components[0].menuItems[0].action')
    expect(refusal).toContain('runs from a button only')
  })

  test('judges a shared component too', () => {
    const config = {
      ...configWith([], false),
      components: [{ name: 'subscribe', type: 'button', action: subscribe }],
    }
    expect(validatePageCalendarFeeds(config)[0]).toContain("Component 'subscribe': action")
  })

  test('reads nothing from a config that is no object', () => {
    expect(validatePageCalendarFeeds(undefined)).toEqual([])
  })
})
