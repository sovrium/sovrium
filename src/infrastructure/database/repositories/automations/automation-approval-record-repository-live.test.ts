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
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AutomationApprovalRepositoryLive } from './automation-approval-repository-live'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** An in-memory SQLite database migrated by the shipped migrations, with one automation. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('a1', 'review-contract', '{}', '[]', 0, 0)`
  )
  client.run(
    `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('quartzite', 'quartzite', 'quartzite', 0)`
  )
  return { client, db: orm as unknown as PortableDb }
}

/** A run of the automation, in `status`. */
const insertRun = (client: SqliteDatabase, id: string, status: string, confidential = 0) =>
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at, confidential) VALUES (?, 'a1', ?, 0, ?)`,
    [id, status, confidential]
  )

/** Run `use` against the live repository over `db`. */
const withRepository = <A, E>(
  db: PortableDb,
  use: (
    repo: typeof AutomationApprovalRepository.Service
  ) => Effect.Effect<A, E, OrganizationBoundary>,
  reach: OrganizationReach = NEUTRAL_REACH
) =>
  Effect.runPromise(
    Effect.result(
      Effect.gen(function* () {
        return yield* use(yield* AutomationApprovalRepository)
      }).pipe(
        withinReach(reach),
        Effect.provide(AutomationApprovalRepositoryLive),
        Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
      )
    )
  )

const lockOn = (runId: string) => ({
  message: 'Please review',
  stepIndex: 0,
  runId,
  timeoutSeconds: undefined,
  expiresAt: undefined,
  approvers: undefined,
  record: { table: 'contracts', recordId: '1', lock: true },
})

describe('one waiting lock per record', () => {
  test('a second locking request on a record a waiting one locks fails', async () => {
    const { client, db } = migratedDatabase()
    insertRun(client, 'r1', 'waiting-approval')
    insertRun(client, 'r2', 'waiting-approval')
    const first = await withRepository(db, (repo) => repo.insertPending(lockOn('r1')))
    expect(first._tag).toBe('Success')
    const second = await withRepository(db, (repo) => repo.insertPending(lockOn('r2')))
    expect(second._tag === 'Failure' && second.failure._tag).toBe('ApprovalRecordLockedError')
  })

  test('a request whose run no longer waits is closed, and the new one waits', async () => {
    const { client, db } = migratedDatabase()
    insertRun(client, 'r1', 'waiting-approval')
    insertRun(client, 'r2', 'waiting-approval')
    await withRepository(db, (repo) => repo.insertPending(lockOn('r1')))
    client.run(`UPDATE system_automation_runs SET status = 'cancelled' WHERE id = 'r1'`)
    const second = await withRepository(db, (repo) => repo.insertPending(lockOn('r2')))
    expect(second._tag).toBe('Success')
    const statuses = client
      .query<{ run_id: string; status: string }, []>(
        'SELECT run_id, status FROM system_automation_approval_requests ORDER BY run_id'
      )
      .all()
    expect(statuses).toEqual([
      { run_id: 'r1', status: 'cancelled' },
      { run_id: 'r2', status: 'pending' },
    ])
  })
})

describe('the record approvals list', () => {
  test('locks only while the request and its run wait; a cancelled run reads cancelled', async () => {
    const { client, db } = migratedDatabase()
    insertRun(client, 'r1', 'waiting-approval')
    await withRepository(db, (repo) => repo.insertPending(lockOn('r1')))
    const waiting = await withRepository(db, (repo) =>
      repo.listRecordRequests({ table: 'contracts', recordId: '1' })
    )
    expect(waiting._tag === 'Success' && waiting.success[0]).toMatchObject({
      status: 'pending',
      recordLock: true,
    })
    client.run(`UPDATE system_automation_runs SET status = 'cancelled' WHERE id = 'r1'`)
    const cancelled = await withRepository(db, (repo) =>
      repo.listRecordRequests({ table: 'contracts', recordId: '1' })
    )
    expect(cancelled._tag === 'Success' && cancelled.success[0]).toMatchObject({
      status: 'cancelled',
      recordLock: false,
    })
  })

  test("a confidential automation's request is listed without its message", async () => {
    const { client, db } = migratedDatabase()
    insertRun(client, 'r1', 'waiting-approval', 1)
    await withRepository(db, (repo) => repo.insertPending(lockOn('r1')))
    const listed = await withRepository(db, (repo) =>
      repo.listRecordRequests({ table: 'contracts', recordId: '1' })
    )
    expect(listed._tag === 'Success' && listed.success[0]?.message).toBeNull()
  })
})

describe('the approvals of a record in an app serving organisations', () => {
  const app = {
    name: 'print-shop',
    auth: { organizations: { sharedTables: ['contracts'] } },
    tables: [{ name: 'contracts' }, { name: 'jobs' }],
  } as unknown as App
  const inside = (id: string) => reachOfOrganization(app, { id })

  test('those of a shared record go to the organisation that asked and to staff, those of a job to its readers', async () => {
    const { client, db } = migratedDatabase()
    const ask = async (runId: string, table: string, reach: OrganizationReach) => {
      insertRun(client, runId, 'waiting-approval')
      const record = { table, recordId: '1', lock: false }
      await withRepository(db, (repo) => repo.insertPending({ ...lockOn(runId), record }), reach)
    }
    await ask('r1', 'contracts', inside('quartzite'))
    // The studio's own automation asks about the job of a customer.
    await ask('r2', 'jobs', reachOfStaff(app))
    const listed = async (table: string, reach: OrganizationReach) => {
      const read = await withRepository(
        db,
        (repo) => repo.listRecordRequests({ table, recordId: '1' }),
        reach
      )
      return read._tag === 'Success' ? read.success.length : read.failure
    }
    expect(await listed('contracts', inside('quartzite'))).toBe(1)
    expect(await listed('contracts', inside('feldspar'))).toBe(0)
    expect(await listed('contracts', reachOfStaff(app))).toBe(1)
    expect(await listed('jobs', inside('quartzite'))).toBe(1)
    expect(await listed('contracts', NEUTRAL_REACH)).toBe(1)
  })
})
