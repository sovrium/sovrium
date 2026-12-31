/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  CalendarFeedTokenRepository,
  type CalendarFeedTokenRecord,
} from '@/application/ports/repositories/tables/calendar-feed-token-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  calendarFeedPath,
  mintCalendarFeedToken,
  purgeCalendarFeedAddresses,
  readCalendarFeedToken,
  revokeCalendarFeedToken,
  tablesDeclaringFeed,
} from './calendar-feed'
import type { App } from '@/domain/models/app'

const key = (userId: string, tableName: string) => `${userId}/${tableName}`

/** An in-memory port: one row per user and table, as the unique index keeps it. */
const memoryRepository = () => {
  const rows = new Map<string, CalendarFeedTokenRecord & { readonly tokenDigest: string }>()
  const strip = (row: (CalendarFeedTokenRecord & { readonly tokenDigest: string }) | undefined) =>
    row === undefined
      ? undefined
      : {
          userId: row.userId,
          tableName: row.tableName,
          createdAt: row.createdAt,
          organizationId: null,
        }
  return {
    rows,
    service: CalendarFeedTokenRepository.of({
      replace: ({ userId, tableName, tokenDigest }) =>
        Effect.sync(() => {
          const row = {
            userId,
            tableName,
            tokenDigest,
            createdAt: new Date(0),
            organizationId: null,
          }
          rows.set(key(userId, tableName), row)
          return strip(row)!
        }),
      find: (userId, tableName) => Effect.sync(() => strip(rows.get(key(userId, tableName)))),
      findByDigest: (digest) =>
        Effect.sync(() => strip([...rows.values()].find((row) => row.tokenDigest === digest))),
      revoke: (userId, tableName) => Effect.sync(() => rows.delete(key(userId, tableName))),
      purgeTablesWithoutFeed: (keep) =>
        Effect.sync(() => {
          const stale = [...rows.entries()].filter(([, row]) => !keep.has(row.tableName))
          stale.forEach(([at]) => rows.delete(at))
          return stale.length
        }),
    }),
  }
}

const run = <A, E>(
  repository: ReturnType<typeof memoryRepository>,
  program: Effect.Effect<A, E, CalendarFeedTokenRepository | OrganizationBoundary>
) =>
  Effect.runPromise(
    program.pipe(
      Effect.provideService(CalendarFeedTokenRepository, repository.service),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('calendar feed addresses', () => {
  test('a mint returns a 256-bit hex token and stores only its SHA-256 digest', async () => {
    const repository = memoryRepository()
    const { token } = await run(repository, mintCalendarFeedToken('ines', 'meetings'))
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    const [stored] = [...repository.rows.values()]
    expect(stored?.tokenDigest).toBe(createHash('sha256').update(token).digest('hex'))
    expect(JSON.stringify(stored)).not.toContain(token)
  })

  test('minting again replaces the address; revoking removes it once', async () => {
    const repository = memoryRepository()
    const first = await run(repository, mintCalendarFeedToken('ines', 'meetings'))
    const second = await run(repository, mintCalendarFeedToken('ines', 'meetings'))
    expect(second.token).not.toBe(first.token)
    expect(repository.rows.size).toBe(1)
    expect(await run(repository, readCalendarFeedToken('ines', 'meetings'))).toMatchObject({
      userId: 'ines',
    })
    expect(await run(repository, revokeCalendarFeedToken('ines', 'meetings'))).toBe(true)
    expect(await run(repository, revokeCalendarFeedToken('ines', 'meetings'))).toBe(false)
    expect(await run(repository, readCalendarFeedToken('ines', 'meetings'))).toBeUndefined()
  })

  test('a purge deletes the addresses of every table the config no longer publishes', async () => {
    const repository = memoryRepository()
    await run(repository, mintCalendarFeedToken('ines', 'meetings'))
    await run(repository, mintCalendarFeedToken('ines', 'leave'))
    await run(repository, mintCalendarFeedToken('kofi', 'leave'))
    const app = {
      name: 'atelier',
      tables: [
        { id: 1, name: 'meetings', fields: [] },
        { id: 2, name: 'leave', fields: [], calendarFeed: { start: 'first_day', title: 'reason' } },
      ],
    } as unknown as App
    expect([...tablesDeclaringFeed(app)]).toEqual(['leave'])
    expect(await run(repository, purgeCalendarFeedAddresses(app))).toBe(1)
    expect([...repository.rows.values()].map((row) => row.tableName)).toEqual(['leave', 'leave'])
    // A config with no table at all deletes every address.
    expect(await run(repository, purgeCalendarFeedAddresses({ name: 'atelier' } as App))).toBe(2)
    expect(repository.rows.size).toBe(0)
  })

  test('the address path names the table and the token', () => {
    expect(calendarFeedPath('meetings', 'abc')).toBe('/api/tables/meetings/calendar-feed/abc.ics')
  })
})
