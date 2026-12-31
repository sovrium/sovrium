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
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { listedStatusOf } from './automation-approval-record-repository-live'
import { AutomationApprovalRepositoryLive } from './automation-approval-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * An in-memory SQLite database migrated by the shipped migrations, with one
 * automation, behind the runtime's serialised client: its transactions are
 * atomic and queue behind one another, as on a running server.
 */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite'),
  })
  client.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('a1', 'budget-review', '{}', '[]', 0, 0)`
  )
  const db = makeSerializedSqliteClient(client, { logQuery: () => undefined })
  return { client, db: db as unknown as PortableDb }
}

/** The requests stored as pending. */
const pendingCount = (client: SqliteDatabase) =>
  client
    .query<{ n: number }, []>(
      `SELECT COUNT(*) AS n FROM system_automation_approval_requests WHERE status = 'pending'`
    )
    .get()

const insertRun = (client: SqliteDatabase, id: string, status: string) =>
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES (?, 'a1', ?, 0)`,
    [id, status]
  )

const withRepository = <A, E>(
  db: PortableDb,
  use: (
    repo: typeof AutomationApprovalRepository.Service
  ) => Effect.Effect<A, E, OrganizationBoundary>
) =>
  Effect.runPromise(
    Effect.result(
      Effect.gen(function* () {
        return yield* use(yield* AutomationApprovalRepository)
      }).pipe(
        withinReach(NEUTRAL_REACH),
        Effect.provide(AutomationApprovalRepositoryLive),
        Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
      )
    )
  )

const freezeOn = (runId: string) => ({
  message: 'Please approve the budget',
  stepIndex: 0,
  runId,
  timeoutSeconds: undefined,
  expiresAt: undefined,
  approvers: undefined,
  tables: { names: ['budget_lines', 'budget_totals'], lock: true },
})

describe('one waiting freeze per table', () => {
  test('a raise still in progress (its run still running) is never closed by a second one', async () => {
    const { client, db } = migratedDatabase()
    insertRun(client, 'r1', 'running')
    insertRun(client, 'r2', 'running')
    const first = await withRepository(db, (repo) => repo.insertPending(freezeOn('r1')))
    expect(first._tag).toBe('Success')
    const second = await withRepository(db, (repo) => repo.insertPending(freezeOn('r2')))
    expect(second._tag === 'Failure' && second.failure._tag).toBe('ApprovalTableFrozenError')
    const freezing = client
      .query<{ n: number }, []>(
        'SELECT COUNT(*) AS n FROM system_automation_approval_tables WHERE freezing = 1'
      )
      .get()
    expect(freezing).toEqual({ n: 2 })
    expect(pendingCount(client)).toEqual({ n: 1 })
  })

  test('two raises at the same moment end with one waiting request', async () => {
    const { client, db } = migratedDatabase()
    insertRun(client, 'r1', 'running')
    insertRun(client, 'r2', 'running')
    const outcomes = await Promise.all([
      withRepository(db, (repo) => repo.insertPending(freezeOn('r1'))),
      withRepository(db, (repo) => repo.insertPending(freezeOn('r2'))),
    ])
    expect(outcomes.map((outcome) => outcome._tag).toSorted()).toEqual(['Failure', 'Success'])
    const refused = outcomes.find((outcome) => outcome._tag === 'Failure')
    expect(refused?._tag === 'Failure' && refused.failure._tag).toBe('ApprovalTableFrozenError')
    expect(pendingCount(client)).toEqual({ n: 1 })
  })

  test('a freeze whose run ended no longer holds the table', async () => {
    const { client, db } = migratedDatabase()
    insertRun(client, 'r1', 'waiting-approval')
    insertRun(client, 'r2', 'waiting-approval')
    await withRepository(db, (repo) => repo.insertPending(freezeOn('r1')))
    client.run(`UPDATE system_automation_runs SET status = 'cancelled' WHERE id = 'r1'`)
    const second = await withRepository(db, (repo) => repo.insertPending(freezeOn('r2')))
    expect(second._tag).toBe('Success')
  })
})

/** An instant, from its ISO spelling. */
const at = (iso: string) => new Date(iso)

describe('listedStatusOf', () => {
  const base = {
    approvedById: null,
    expiresAt: at('2027-01-10T00:00:00Z'),
    respondedAt: null,
  }

  test('pending while its run waits, cancelled once it no longer does', () => {
    expect(listedStatusOf({ ...base, status: 'pending', runStatus: 'waiting-approval' })).toBe(
      'pending'
    )
    expect(listedStatusOf({ ...base, status: 'pending', runStatus: 'cancelled' })).toBe('cancelled')
  })

  test('expired at its deadline, whatever onTimeout says, and kept after the run is cancelled', () => {
    const closed = { ...base, respondedAt: at('2027-01-10T00:01:00Z') }
    for (const status of ['rejected', 'approved']) {
      for (const runStatus of ['running', 'cancelled', 'completed']) {
        expect(listedStatusOf({ ...closed, status, runStatus })).toBe('expired')
      }
    }
  })

  test("a run's cancellation before any deadline reads cancelled", () => {
    expect(
      listedStatusOf({
        ...base,
        status: 'rejected',
        runStatus: 'cancelled',
        respondedAt: at('2027-01-05T00:00:00Z'),
      })
    ).toBe('cancelled')
    expect(
      listedStatusOf({ ...base, status: 'cancelled', runStatus: 'cancelled', expiresAt: null })
    ).toBe('cancelled')
  })

  test("an erased approver's decision keeps its status", () => {
    const decided = { ...base, respondedAt: at('2027-01-05T00:00:00Z') }
    expect(listedStatusOf({ ...decided, status: 'approved', runStatus: 'completed' })).toBe(
      'approved'
    )
    expect(listedStatusOf({ ...decided, status: 'rejected', runStatus: 'rejected' })).toBe(
      'rejected'
    )
  })
})
