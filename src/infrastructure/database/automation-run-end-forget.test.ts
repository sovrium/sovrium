/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The end of a run whose writes stay deletes its write journal in the
 * transaction that writes the end: when the deletion fails, the end is not
 * written either, and the run stays under way for the road of a crash. Pinned
 * on a migrated in-memory SQLite database, through the server's own client
 * (its transactions atomic across awaits), with the statements counted.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect, Exit } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { AutomationRunRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-run-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const OWNER = '0123456789abcdef.00000000000000aa.0000000000000001'
const PEER = '0123456789abcdef.00000000000000bb.0000000000000002'

/** Run `run-1` in `status`, owned by `owner`, with two journalled writes; its statements counted. */
const database = (run: { readonly status: string; readonly owner: string | null }) => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite'),
  })
  client.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('a1', 'restock', '{}', '[]', 0, 0)`
  )
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at, owner_server) VALUES ('run-1', 'a1', ?, 0, ?)`,
    [run.status, run.owner]
  )
  ;['e1', 'e2'].forEach((id, index) =>
    client.run(
      `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
       VALUES (?, 'run-1', ?, 'stock', '1', 'update', '{}', 2, 0)`,
      [id, index + 1]
    )
  )
  const counted = { statements: 0 }
  const db = makeSerializedSqliteClient(client, {
    logQuery: () => {
      counted.statements += 1
    },
  }) as unknown as PortableDb
  return { client, db, counted }
}

/** The database refuses to delete a journal entry: the forget fails on it. */
const refuseForget = (client: SqliteDatabase) =>
  client.run(`CREATE TRIGGER refuse_forget BEFORE DELETE ON system_automation_run_writes
    BEGIN SELECT RAISE(ABORT, 'journal unavailable'); END`)

const withRuns = <A, E>(
  db: PortableDb,
  use: (runs: AutomationRunRepository['Service']) => Effect.Effect<A, E>
) =>
  Effect.runPromiseExit(
    AutomationRunRepository.use(use).pipe(
      Effect.provide(AutomationRunRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') }),
      Effect.provideService(RunOwner, { name: OWNER })
    )
  )

const entries = (client: SqliteDatabase) =>
  client.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM system_automation_run_writes').get()?.n

const statusOf = (client: SqliteDatabase) =>
  client.query<{ status: string }, []>('SELECT status FROM system_automation_runs').get()?.status

const STOPPED = { id: 'run-1', status: 'failed', error: 'stopped', completedAt: new Date(0) }

describe('the end of a run whose writes stay', () => {
  test('deletes the journal with the end', async () => {
    const { client, db } = database({ status: 'running', owner: OWNER })
    const ended = await withRuns(db, (runs) =>
      runs.finaliseRun({ ...STOPPED, forgetWrites: { owner: OWNER } })
    )
    expect(Exit.isSuccess(ended)).toBe(true)
    expect(statusOf(client)).toBe('failed')
    expect(entries(client)).toBe(0)
  })

  test('is not written when the journal cannot be deleted: the run stays under way', async () => {
    const { client, db } = database({ status: 'running', owner: OWNER })
    refuseForget(client)
    const ended = await withRuns(db, (runs) =>
      runs.finaliseRun({ ...STOPPED, forgetWrites: { owner: OWNER } })
    )
    expect(Exit.isFailure(ended)).toBe(true)
    expect(statusOf(client)).toBe('running')
    expect(entries(client)).toBe(2)
  })

  test('a rejected approval is not written either when its journal cannot be deleted', async () => {
    const { client, db } = database({ status: 'waiting-approval', owner: OWNER })
    refuseForget(client)
    const ended = await withRuns(db, (runs) =>
      runs.updateStatus({ id: 'run-1', status: 'rejected', forgetWrites: {} })
    )
    expect(Exit.isFailure(ended)).toBe(true)
    expect(statusOf(client)).toBe('waiting-approval')
    expect(entries(client)).toBe(2)
  })

  test('a cancel of a run on a long wait is not written either when its journal cannot be deleted', async () => {
    const { client, db } = database({ status: 'waiting-delay', owner: OWNER })
    refuseForget(client)
    const ended = await withRuns(db, (runs) =>
      runs.cancelWaitingRun({ id: 'run-1', error: 'Run cancelled', forgetWrites: {} })
    )
    expect(Exit.isFailure(ended)).toBe(true)
    expect(statusOf(client)).toBe('waiting-delay')
    expect(entries(client)).toBe(2)
  })

  test('a cancel deletes the journal with the end', async () => {
    const { client, db } = database({ status: 'waiting-approval', owner: OWNER })
    await withRuns(db, (runs) =>
      runs.updateStatus({ id: 'run-1', status: 'cancelled', forgetWrites: {} })
    )
    expect(statusOf(client)).toBe('cancelled')
    expect(entries(client)).toBe(0)
  })

  test('a run another server took is left as it stands, its journal with it', async () => {
    const { client, db } = database({ status: 'running', owner: PEER })
    const ended = await withRuns(db, (runs) =>
      runs.finaliseRun({ ...STOPPED, forgetWrites: { owner: OWNER } })
    )
    expect(Exit.isSuccess(ended) ? ended.value : 'failed').toBeUndefined()
    expect(statusOf(client)).toBe('running')
    expect(entries(client)).toBe(2)
  })

  test('a run a sweep already closed keeps its journal for the undo it owes', async () => {
    const { client, db } = database({ status: 'failed', owner: null })
    await withRuns(db, (runs) => runs.finaliseRun({ ...STOPPED, forgetWrites: { owner: OWNER } }))
    expect(entries(client)).toBe(2)
  })

  test('costs fewer statements than a forget followed by the end: the owner rides the update', async () => {
    const separate = database({ status: 'running', owner: OWNER })
    await withRuns(separate.db, (runs) =>
      Effect.flatMap(runs.clearRunWrites({ runId: 'run-1', owner: OWNER }), () =>
        runs.finaliseRun(STOPPED)
      )
    )
    const atomic = database({ status: 'running', owner: OWNER })
    await withRuns(atomic.db, (runs) =>
      runs.finaliseRun({ ...STOPPED, forgetWrites: { owner: OWNER } })
    )
    expect(entries(atomic.client)).toBe(0)
    expect(atomic.counted.statements).toBe(separate.counted.statements - 1)
  })
})
