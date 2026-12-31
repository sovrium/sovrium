/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The unit a form submission is written in, on PostgreSQL: the ledger's
 * reservation opens a transaction of its own, which inside the unit is a
 * savepoint of it, and the per-form lock it takes is held until the whole
 * unit commits, so a second submission of the same form waits for the first
 * to be stored or given back. A failure after the reservation keeps nothing.
 *
 * Pinned against a real PostgreSQL testcontainer migrated by the real
 * migrations; the lock is probed from a second connection.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Data, Effect, Exit, Layer } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { FormSubmissionRepositoryLive } from '@/infrastructure/database/repositories/forms/form-submission-repository-live'
import { RecordWriteUnitLive } from './record-write-unit-repository-live'
import type { JudgedAnswers } from '@/application/ports/repositories/forms/judged-answers'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'record-write-unit-repository-live.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

class RecordRefused extends Data.TaggedError('RecordRefused') {}

describe.skipIf(!dockerReachable)('a submission written as one unit on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let probe: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    client = new SQL(url)
    probe = new SQL(url)
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await probe?.close()
    await container?.stop()
  })

  const services = () =>
    Layer.mergeAll(RecordWriteUnitLive, FormSubmissionRepositoryLive).pipe(
      Layer.provide(
        Layer.succeed(Database, {
          client: drizzle({ client }) as unknown as PortableDb,
          dialect: dialectOf('postgres'),
        })
      )
    )

  /** Whether a second connection can take the form's lock now; released at once when it can. */
  const lockFree = async (formName: string): Promise<boolean> => {
    const [row] = (await probe.unsafe(
      `SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS free`,
      [formName]
    )) as { free: boolean }[]
    if (row?.free === true) {
      await probe.unsafe(`SELECT pg_advisory_unlock(hashtextextended($1, 0))`, [formName])
    }
    return row?.free === true
  }

  const ledgerRows = async (formName: string): Promise<number> => {
    const [row] = (await probe.unsafe(
      `SELECT count(*)::int AS size FROM system.form_submissions WHERE form_name = $1`,
      [formName]
    )) as { size: number }[]
    return row?.size ?? 0
  }

  /** Reserve the form's one place, then report whether the lock is still held inside the unit. */
  const reserveThen = <E>(formName: string, after: Effect.Effect<void, E>) =>
    Effect.gen(function* () {
      const ledger = yield* FormSubmissionRepository
      const reserved = yield* ledger.reserveTopLevelSlot({
        ...{ formName, formId: 1, status: 'submitted' },
        data: { name: 'Ada' } as unknown as JudgedAnswers,
        ...{ maxSubmissions: 1, countStatuses: ['submitted'] },
      })
      const heldInside = yield* Effect.tryPromise(() => lockFree(formName))
      yield* after
      return { reserved: reserved !== undefined, heldInside: !heldInside }
    })

  const inUnit = <A, E>(
    body: Effect.Effect<A, E, FormSubmissionRepository | OrganizationBoundary>
  ) =>
    Effect.runPromiseExit(
      Effect.flatMap(RecordWriteUnit, (unit) => unit.inOneTransaction(undefined, body)).pipe(
        withinReach(NEUTRAL_REACH),
        Effect.provide(services())
      )
    )

  test('the lock the reservation takes in its savepoint is held until the unit commits', async () => {
    const exit = await inUnit(reserveThen('signup', Effect.void))
    expect(Exit.isSuccess(exit) ? exit.value : exit).toEqual({ reserved: true, heldInside: true })
    expect(await lockFree('signup')).toBe(true)
    expect(await ledgerRows('signup')).toBe(1)
  })

  test('a refusal after the reservation keeps no row and frees the lock', async () => {
    const exit = await inUnit(reserveThen('waitlist', Effect.fail(new RecordRefused())))
    expect(JSON.stringify(exit)).toContain('RecordRefused')
    expect(await lockFree('waitlist')).toBe(true)
    expect(await ledgerRows('waitlist')).toBe(0)
  })
})
