/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Ref } from 'effect'
import { Hono } from 'hono'
import { ViewExportLimits } from '@/application/ports/services/view-export-limits'
import { FEED_READS_PER_MINUTE } from '@/domain/models/app/tables/views/feed-service'
import { feedKeyMatches, gateFeedRead, VIEW_FEED_ROUTE } from './view-feed-routes'
import type { App } from '@/domain/models/app'
import type { ReservationCounts } from '@/domain/models/app/tables/email-export-bounds-service'
import type { FeedReadWindows } from '@/domain/models/app/tables/views/feed-service'

const KEY = 'k3y-for-the-registrations-feed-2026-11-11'

describe('feedKeyMatches', () => {
  test('the key itself matches', () => {
    expect(feedKeyMatches(KEY, KEY)).toBe(true)
  })

  test('a key one character off, longer, shorter or empty does not', () => {
    expect(feedKeyMatches(KEY, `${KEY.slice(0, -1)}2`)).toBe(false)
    expect(feedKeyMatches(KEY, `${KEY}x`)).toBe(false)
    expect(feedKeyMatches(KEY, KEY.slice(1))).toBe(false)
    expect(feedKeyMatches(KEY, '')).toBe(false)
  })
})

const VARIABLE = 'VIEW_FEED_ROUTES_TEST_KEY'
const FEED_BUDGET_KEY = 'orders\u0000open'

const app = {
  env: [{ key: VARIABLE }],
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [],
      views: [
        {
          id: 'open',
          name: 'Open',
          feed: { readAs: 'feeds@acme.example', key: `$env.${VARIABLE}` },
        },
      ],
    },
  ],
} as unknown as App

interface Limits {
  readonly emailedAddresses: Ref.Ref<ReservationCounts>
  readonly feedReads: Ref.Ref<FeedReadWindows>
  readonly feedsInFlight: Ref.Ref<ReadonlySet<string>>
}

const freshLimits = (): Limits => ({
  emailedAddresses: Ref.makeUnsafe<ReservationCounts>(new Map()),
  feedReads: Ref.makeUnsafe<FeedReadWindows>(new Map()),
  feedsInFlight: Ref.makeUnsafe<ReadonlySet<string>>(new Set()),
})

/** The gate's answer to `path`: `admitted` for a request let through, else the refusal. */
const ask = async (limits: Limits, path: string): Promise<Response> => {
  const hono = new Hono()
  hono.get(VIEW_FEED_ROUTE, async (c) => {
    const gate = await Effect.runPromise(
      Effect.provideService(
        gateFeedRead(c, app, 'csv'),
        ViewExportLimits,
        ViewExportLimits.of(limits)
      )
    )
    return gate.admitted ? c.text('admitted') : gate.response
  })
  return hono.request(path)
}

/** What a client can tell apart: status, body and headers. */
const shape = async (response: Response) => ({
  status: response.status,
  body: await response.text(),
  headers: [...response.headers.entries()].sort(),
})

describe('gateFeedRead', () => {
  beforeAll(() => {
    process.env[VARIABLE] = KEY
  })
  afterAll(() => {
    delete process.env[VARIABLE]
  })

  test('requests with no key or a wrong key never move a feed budget nor its slot', async () => {
    const limits = freshLimits()
    Effect.runSync(Ref.set(limits.feedsInFlight, new Set([FEED_BUDGET_KEY])))
    const refused = await Promise.all(
      Array.from({ length: FEED_READS_PER_MINUTE + 5 }, (_, i) =>
        ask(limits, `/api/tables/orders/views/open/feed.csv${i % 2 === 0 ? '' : '?key=wrong'}`)
      )
    )
    expect(refused.map((r) => r.status).filter((s) => s !== 404 && s !== 429)).toEqual([])
    expect(Effect.runSync(Ref.get(limits.feedReads)).has(FEED_BUDGET_KEY)).toBe(false)
    expect([...Effect.runSync(Ref.get(limits.feedsInFlight))]).toEqual([FEED_BUDGET_KEY])
    const matched = await ask(limits, `/api/tables/orders/views/open/feed.csv?key=${KEY}`)
    expect(await matched.text()).toBe('admitted')
    expect(Effect.runSync(Ref.get(limits.feedReads)).get(FEED_BUDGET_KEY)).toHaveLength(1)
  })

  test('an unknown address and a real feed with a wrong key get the same answers, before and after the refusal budget is spent', async () => {
    const limits = freshLimits()
    const unknown = '/api/tables/orders/views/closed/feed.csv?key=wrong'
    const wrongKey = '/api/tables/orders/views/open/feed.csv?key=wrong'
    const before = [
      await shape(await ask(limits, unknown)),
      await shape(await ask(limits, wrongKey)),
    ]
    expect(before[0]).toEqual(before[1])
    expect(before[0]?.status).toBe(404)
    await Promise.all(
      Array.from({ length: FEED_READS_PER_MINUTE }, () =>
        ask(limits, '/api/tables/x/views/y/feed.csv')
      )
    )
    const after = [
      await shape(await ask(limits, unknown)),
      await shape(await ask(limits, wrongKey)),
    ]
    expect(after[0]).toEqual(after[1])
    expect(after[0]?.status).toBe(429)
  })
})
