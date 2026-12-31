/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { ConfigApplyRepository } from '@/application/ports/repositories/automations/config-apply-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import {
  planConfigApply,
  type ConfigApplyState,
} from '@/domain/models/app/automations/trigger/config-applied-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { ConfigApplyRepositoryLive } from './config-apply-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite'),
  })
  const db = makeSerializedSqliteClient(client, { logQuery: () => undefined })
  return { client, db: db as unknown as PortableDb }
}

const run = <A>(
  db: PortableDb,
  use: (repo: typeof ConfigApplyRepository.Service) => Effect.Effect<A, unknown>
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* ConfigApplyRepository)
    }).pipe(
      Effect.provide(ConfigApplyRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') }),
      Effect.provideService(RunOwner, {
        name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa',
      })
    )
  )

const state = (version: string): ConfigApplyState => ({
  version,
  pageHashes: { '/': `${version}-home` },
  fileHashes: { 'app.yaml': `${version}-file` },
})

/**
 * One process applying `next`: read the latest apply, plan, record. The ids of
 * the runs it queued when this process recorded the version, `undefined` when
 * nothing was recorded (the same configuration, or one recorded before).
 */
const applyOnce = (db: PortableDb, next: ConfigApplyState, runs: readonly string[] = []) =>
  run(db, (repo) =>
    Effect.gen(function* () {
      const latest = yield* repo.latest
      const claim = planConfigApply(latest, next, { source: 'start', appliedAt: new Date() })
      if (claim === undefined) return undefined
      return yield* repo.recordAndQueue(
        claim,
        runs.map((automationId) => ({
          automationId,
          triggerName: undefined,
          triggerData: { type: 'config-applied', version: next.version },
          confidential: false,
        }))
      )
    })
  )

describe('ConfigApplyRepositoryLive', () => {
  test('of two processes that read the same latest apply and record the same configuration, one lands', async () => {
    const { db } = migratedDatabase()
    await applyOnce(db, state('A'))
    // Both processes read the latest apply before either records.
    const [left, right] = await run(db, (repo) =>
      Effect.gen(function* () {
        const latest = yield* repo.latest
        const claimOf = (source: 'start' | 'reload') =>
          planConfigApply(latest, state('B'), { source, appliedAt: new Date() })
        const leftClaim = claimOf('start')
        const rightClaim = claimOf('reload')
        if (leftClaim === undefined || rightClaim === undefined) return [false, false] as const
        return [
          (yield* repo.recordAndQueue(leftClaim, [])) !== undefined,
          (yield* repo.recordAndQueue(rightClaim, [])) !== undefined,
        ] as const
      })
    )
    expect([left, right]).toEqual([true, false])
  })

  test('a restart on the same configuration records nothing', async () => {
    const { client, db } = migratedDatabase()
    expect(await applyOnce(db, state('A'))).toEqual([])
    expect(await applyOnce(db, state('A'))).toBeUndefined()
    expect(client.query('SELECT COUNT(*) AS n FROM system_config_applies').get()).toEqual({ n: 1 })
  })

  test('A, then B, then A, then B: each configuration is recorded once, in its order', async () => {
    const { client, db } = migratedDatabase()
    const recorded = [
      await applyOnce(db, state('A')),
      await applyOnce(db, state('B')),
      await applyOnce(db, state('A')),
      await applyOnce(db, state('B')),
    ]
    expect(recorded.map((ids) => ids !== undefined)).toEqual([true, true, false, false])
    expect(
      client
        .query(
          'SELECT version, previous_version, generation FROM system_config_applies ORDER BY generation'
        )
        .all()
    ).toEqual([
      { version: 'A', previous_version: '', generation: 1 },
      { version: 'B', previous_version: 'A', generation: 2 },
    ])
  })

  test('the latest apply reads back its digests', async () => {
    const { db } = migratedDatabase()
    await applyOnce(db, state('A'))
    const latest = await run(db, (repo) => repo.latest)
    expect(latest).toEqual({
      version: 'A',
      previousVersion: '',
      generation: 1,
      pageHashes: { '/': 'A-home' },
      fileHashes: { 'app.yaml': 'A-file' },
    })
  })

  test('the runs an apply queues are written with it, marked, and started once', async () => {
    const { client, db } = migratedDatabase()
    client.run(
      "INSERT INTO system_automation_definitions (id, name, trigger, actions, enabled, created_at, updated_at) VALUES ('7', 'announce', '{}', '[]', 1, 0, 0)"
    )
    const runId = String(((await applyOnce(db, state('A'), ['7'])) ?? [])[0])
    expect(runId).not.toBe('undefined')
    const queued = await run(db, (repo) => repo.queuedRuns)
    expect(queued.map((entry) => [entry.runId, entry.version])).toEqual([[runId, 'A']])
    const first = await run(db, (repo) => repo.claimQueuedRun(runId, new Date()))
    const second = await run(db, (repo) => repo.claimQueuedRun(runId, new Date()))
    expect([first, second]).toEqual([true, false])
    expect(await run(db, (repo) => repo.queuedRuns)).toEqual([])
    expect(
      client.query('SELECT status FROM system_automation_runs WHERE id = ?1').get(runId)
    ).toEqual({ status: 'running' })
  })
})
