/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  countFeedRead,
  declaredViewFeeds,
  FEED_READS_PER_MINUTE,
  feedFormats,
  feedRefusalBudgetKey,
  findFeedTable,
  resolveViewFeed,
  feedKeyValue,
  feedKeyVariable,
  viewFeedKeyRefusal,
} from './feed-service'
import type { App } from '@/domain/models/app'

const feed = { readAs: 'feeds@acme.example', key: '$env.ORDERS_FEED_KEY' }
const app = {
  env: [{ key: 'ORDERS_FEED_KEY', required: false }],
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [],
      views: [
        { id: 'open', name: 'Open', feed },
        { id: 'all', name: 'All' },
      ],
    },
  ],
} as unknown as App

const LONG = 'a'.repeat(32)

describe('declaredViewFeeds', () => {
  test('lists every view declaring a feed, and no other', () => {
    expect(declaredViewFeeds(app)).toEqual([{ tableName: 'orders', viewId: 'open', feed }])
    expect(declaredViewFeeds({ tables: undefined })).toEqual([])
  })
})

describe('feed key', () => {
  test('names its variable and reads its value', () => {
    expect(feedKeyVariable(feed)).toBe('ORDERS_FEED_KEY')
    expect(feedKeyValue(feed, app, { ORDERS_FEED_KEY: LONG })).toBe(LONG)
  })

  test('an unset or blank variable is no key', () => {
    expect(feedKeyValue(feed, app, {})).toBeUndefined()
    expect(feedKeyValue(feed, app, { ORDERS_FEED_KEY: '' })).toBeUndefined()
  })

  test('a variable the app does not declare, or the server keeps for itself, is no key', () => {
    expect(feedKeyValue(feed, { env: [] }, { ORDERS_FEED_KEY: LONG })).toBeUndefined()
    const reserved = { ...feed, key: '$env.AUTH_SECRET' }
    const declaring = { env: [{ key: 'AUTH_SECRET' }] }
    expect(feedKeyValue(reserved, declaring, { AUTH_SECRET: LONG })).toBeUndefined()
  })

  test('formats default to csv', () => {
    expect(feedFormats(feed)).toEqual(['csv'])
    expect(feedFormats({ ...feed, formats: ['xlsx'] })).toEqual(['xlsx'])
  })
})

describe('viewFeedKeyRefusal', () => {
  test('a key under 32 characters refuses naming the variable, never the value', () => {
    const refusal = viewFeedKeyRefusal(app, { ORDERS_FEED_KEY: 'short-key' })
    expect(refusal).toContain('ORDERS_FEED_KEY')
    expect(refusal).not.toContain('short-key')
  })

  test('a key of 31 characters is refused with the released sentence, word for word', () => {
    expect(viewFeedKeyRefusal(app, { ORDERS_FEED_KEY: 'x'.repeat(31) })).toBe(
      "ORDERS_FEED_KEY is too short to key a view's feed: give it at least 32 characters."
    )
  })

  test('a long enough key, or an unset one, lets the boot through', () => {
    expect(viewFeedKeyRefusal(app, { ORDERS_FEED_KEY: LONG })).toBeUndefined()
    expect(viewFeedKeyRefusal(app, {})).toBeUndefined()
  })
})

describe('the table and view a feed address names', () => {
  const named = {
    tables: [
      {
        id: 2,
        name: 'Workshop Registrations',
        fields: [],
        views: [{ id: 'confirmed', name: 'Confirmed', feed }],
      },
    ],
  } as unknown as App

  test('reads the table by its id, its name or its database name', () => {
    for (const key of ['2', 'Workshop Registrations', 'workshop_registrations']) {
      expect(findFeedTable(named.tables, key)?.name).toBe('Workshop Registrations')
    }
    expect(findFeedTable(named.tables, 'Workshop_Registrations')).toBeUndefined()
  })

  test('gives every spelling of one feed the same budget, and a view with no feed none', () => {
    const keys = [
      resolveViewFeed(named, 'workshop_registrations', 'confirmed')?.budgetKey,
      resolveViewFeed(named, 'Workshop Registrations', 'Confirmed')?.budgetKey,
      resolveViewFeed(named, '2', 'confirmed')?.budgetKey,
    ]
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toBeDefined()
    expect(resolveViewFeed(app, 'orders', 'all')).toBeUndefined()
    expect(resolveViewFeed(app, 'missing', 'open')).toBeUndefined()
  })
})

const T0 = 1_800_000_000_000

/** `count` reads of one feed at `at`, from no read at all. */
const readsAt = (count: number, at: number) =>
  Array.from({ length: count }).reduce<ReturnType<typeof countFeedRead>>(
    ([, windows]) => countFeedRead(windows, 'feed', at),
    [{ admitted: true }, new Map()]
  )

describe('countFeedRead', () => {
  test('admits sixty reads a minute and refuses the next, unrecorded, with the wait', () => {
    const [, windows] = readsAt(FEED_READS_PER_MINUTE, T0)
    const [verdict, after] = countFeedRead(windows, 'feed', T0 + 1000)
    expect(verdict).toEqual({ admitted: false, retryAfterSeconds: 59 })
    expect(after.get('feed')).toHaveLength(FEED_READS_PER_MINUTE)
    expect(countFeedRead(after, 'other', T0 + 1000)[0]).toEqual({ admitted: true })
  })

  test('admits again once the minute has passed, and forgets a feed with no read left', () => {
    const [, windows] = readsAt(FEED_READS_PER_MINUTE, T0)
    const [verdict, after] = countFeedRead(windows, 'other', T0 + 60_000)
    expect(verdict).toEqual({ admitted: true })
    expect([...after.keys()]).toEqual(['other'])
  })
})

describe('feedRefusalBudgetKey', () => {
  test('one key per client address, never a feed key', () => {
    expect(feedRefusalBudgetKey('203.0.113.7')).toBe(feedRefusalBudgetKey('203.0.113.7'))
    expect(feedRefusalBudgetKey('203.0.113.7')).not.toBe(feedRefusalBudgetKey('203.0.113.8'))
    expect(feedRefusalBudgetKey('203.0.113.7')).not.toBe(
      resolveViewFeed(app, 'orders', 'open')?.budgetKey
    )
  })
})
