/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NO_READ_SET_CACHE, ReadSetCache } from '@/application/ports/services/read-set-cache'
import { SharedRowCounts } from '@/application/ports/services/shared-row-counts'
import { countRowsOnce } from '@/application/use-cases/tables/shared-plain-count'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { requestRowCounts } from './shared-row-counts'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

const session = { userId: 'u1' } as UserSession

/** A count read that records each time the database is asked. */
const countingRead = () => {
  const asked = { times: 0 }
  const read = Effect.sync(() => {
    asked.times += 1
    return { count: '4' }
  })
  return { asked, read }
}

const shared = <A, E>(
  program: Effect.Effect<A, E, OrganizationBoundary>,
  counts = requestRowCounts()
) =>
  Effect.runPromise(
    program.pipe(Effect.provideService(SharedRowCounts, counts), withinReach(NEUTRAL_REACH))
  )

describe('one count for the same rows within a request', () => {
  const rows = { session, tableName: 'deals', aggregate: { count: true } }

  test('two plain counts of the same rows are one statement, each answered', async () => {
    const { asked, read } = countingRead()
    const counts = requestRowCounts()
    const [a, b] = await shared(
      Effect.all([
        countRowsOnce(rows, read),
        countRowsOnce({ ...rows, aggregate: { count: true, shortcut: true } as never }, read),
      ]),
      counts
    )
    expect(asked.times).toBe(1)
    expect(a).toEqual(b)
  })

  test('another filter, the deleted rows, another reader or a sum is its own statement', async () => {
    const { asked, read } = countingRead()
    const counts = requestRowCounts()
    await shared(
      Effect.all([
        countRowsOnce(rows, read),
        countRowsOnce({ ...rows, filter: { and: [] } as never }, read),
        countRowsOnce({ ...rows, includeDeleted: true }, read),
        countRowsOnce({ ...rows, session: { userId: 'u2' } as UserSession }, read),
        countRowsOnce({ ...rows, aggregate: { count: true, sum: ['value'] } }, read),
      ]),
      counts
    )
    expect(asked.times).toBe(5)
  })

  test('a count is not shared across a write: once the clock moved, the rows are counted again', async () => {
    const { asked, read } = countingRead()
    const counts = requestRowCounts()
    const clock = { moment: 7 }
    const cache = { ...NO_READ_SET_CACHE, moment: () => clock.moment }
    const ask = () =>
      shared(countRowsOnce(rows, read).pipe(Effect.provideService(ReadSetCache, cache)), counts)

    await ask()
    await ask()
    expect(asked.times).toBe(1)
    clock.moment = 8
    await ask()
    await ask()
    expect(asked.times).toBe(2)
  })

  test('nothing is shared across requests, nor without the request’s counts', async () => {
    const { asked, read } = countingRead()
    await shared(countRowsOnce(rows, read))
    await shared(countRowsOnce(rows, read))
    await Effect.runPromise(countRowsOnce(rows, read).pipe(withinReach(NEUTRAL_REACH)))
    expect(asked.times).toBe(3)
  })
})
