/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { CronTickClaimRepository } from '@/application/ports/repositories/automations/cron-tick-claim-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { CronTickClaimRepositoryLive } from './cron-tick-claim-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * SQLite runs one process, so a tick is always this server's to run: the claim
 * is granted without a statement. The PostgreSQL half, where the first server
 * to claim a tick wins, is `cron-tick-claim-repository-live.pg.test.ts`.
 */

/** A client that fails the test on any use: a claim on SQLite must not touch it. */
const untouchable = new Proxy(
  {},
  {
    get: (_target, property) => {
      throw new Error(`the SQLite claim used the client (${String(property)})`)
    },
  }
) as unknown as PortableDb

const claim = (tickAt: Date) =>
  Effect.runPromise(
    Effect.flatMap(CronTickClaimRepository, (claims) =>
      claims.claim({ automationName: 'appointment-reminder-digest', entry: 'cron', tickAt })
    ).pipe(
      Effect.provide(CronTickClaimRepositoryLive),
      Effect.provideService(Database, { client: untouchable, dialect: dialectOf('sqlite') })
    )
  )

describe('CronTickClaimRepository on SQLite', () => {
  test('grants every claim, the same tick twice included, without a statement', async () => {
    const tick = new Date('2026-12-08T09:00:00Z')
    expect(await claim(tick)).toBe(true)
    expect(await claim(tick)).toBe(true)
  })
})
