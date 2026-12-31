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
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { AutomationRunRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-run-repository-live'
import { applySqlitePragmas } from '@/infrastructure/database/sql/sqlite-pragmas'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** A migrated in-memory database, served as a server serves it (foreign keys on: refs cascade). */
const database = () => {
  const client = new SqliteDatabase(':memory:')
  applySqlitePragmas(client)
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite'),
  })
  // The two automations the runs belong to: the foreign keys are enforced.
  client.run(
    `INSERT INTO system_automation_definitions (id, name, \`trigger\`, actions, created_at, updated_at)
     VALUES ('a1', 'caller', '{}', '[]', 0, 0), ('a2', 'callee', '{}', '[]', 0, 0)`
  )
  const db = makeSerializedSqliteClient(client, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return { client, db }
}

type Repo = AutomationRunRepository['Service']

const withRepo = <A>(db: PortableDb, body: (repo: Repo) => Effect.Effect<A, unknown>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* body(yield* AutomationRunRepository)
    }).pipe(
      Effect.provide(AutomationRunRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') }),
      Effect.provideService(RunOwner, {
        name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa',
      })
    )
  )

/** The `table/record` refs a run indexed, sorted. */
const refsOf = (client: SqliteDatabase, runId: string): readonly string[] =>
  (
    client
      .query('SELECT table_name, record_id FROM system_automation_run_refs WHERE run_id = ?')
      .all(runId) as ReadonlyArray<{ table_name: string; record_id: string }>
  )
    .map((row) => `${row.table_name}/${row.record_id}`)
    .toSorted()

const count = (client: SqliteDatabase, table: string): number =>
  (client.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

/** A caller still running, and a called run that read two notes. */
const callerAndCallee = async (db: PortableDb) =>
  withRepo(db, (repo) =>
    Effect.gen(function* () {
      const caller = yield* repo.create({ automationId: 'a1', status: 'running' })
      const callee = yield* repo.create({
        automationId: 'a2',
        status: 'success',
        steps: [{ actionName: 'readNote', stepIndex: 0, status: 'success' }],
        refs: [
          { table: 'notes', record: '1' },
          { table: 'notes', record: '2' },
        ],
      })
      return { caller: caller.id, callee: callee.id }
    })
  )

describe('clearRunHistory', () => {
  test('drops the refs of an ended run with its steps, keeping its row', async () => {
    const { client, db } = database()
    const { callee } = await callerAndCallee(db)
    await withRepo(db, (repo) => repo.clearRunHistory(callee))
    expect(refsOf(client, callee)).toEqual([])
    expect(count(client, 'system_automation_run_steps')).toBe(0)
    expect(count(client, 'system_automation_runs')).toBe(2)
  })

  test('hands the refs to the caller that waited for the run before dropping them', async () => {
    const { client, db } = database()
    const { caller, callee } = await callerAndCallee(db)
    await withRepo(db, (repo) => repo.clearRunHistory(callee, { handRefsTo: caller }))
    expect(refsOf(client, caller)).toEqual(['notes/1', 'notes/2'])
    expect(refsOf(client, callee)).toEqual([])
  })

  test('hands nothing to a caller whose row is gone, and still drops the refs', async () => {
    const { client, db } = database()
    const { callee } = await callerAndCallee(db)
    await withRepo(db, (repo) => repo.clearRunHistory(callee, { handRefsTo: 'gone' }))
    expect(refsOf(client, callee)).toEqual([])
    expect(count(client, 'system_automation_run_refs')).toBe(0)
  })

  test('a run that did not succeed keeps its refs while its steps go', async () => {
    const { client, db } = database()
    const { caller, callee } = await callerAndCallee(db)
    await withRepo(db, (repo) =>
      repo.clearRunHistory(callee, { handRefsTo: caller, keepsRefs: true })
    )
    // The mark saying who the run names was indexed is its own: the caller is not given it
    expect(refsOf(client, callee)).toEqual(['@indexed/', 'notes/1', 'notes/2'])
    expect(refsOf(client, caller)).toEqual(['notes/1', 'notes/2'])
    expect(count(client, 'system_automation_run_steps')).toBe(0)
  })
})

describe('readRunRefs', () => {
  test('answers every record the runs indexed, each once, and nothing for no run', async () => {
    const { db } = database()
    const { caller, callee } = await callerAndCallee(db)
    await withRepo(db, (repo) =>
      repo.handRunRefs(caller, {
        refs: [
          { table: 'notes', record: '2' },
          { table: 'notes', record: '3' },
        ],
      })
    )
    const read = await withRepo(db, (repo) => repo.readRunRefs([caller, callee, 'gone']))
    expect(read.map((ref) => `${ref.table}/${ref.record}`).toSorted()).toEqual([
      'notes/1',
      'notes/2',
      'notes/3',
    ])
    expect(await withRepo(db, (repo) => repo.readRunRefs([]))).toEqual([])
  })
})

describe('deleteRun', () => {
  test('hands the refs it indexed and the ones it never indexed to its caller', async () => {
    const { client, db } = database()
    const { caller, callee } = await callerAndCallee(db)
    await withRepo(db, (repo) =>
      repo.deleteRun(callee, {
        handRefsTo: caller,
        unindexed: { refs: [{ table: 'tickets', record: '7' }] },
      })
    )
    expect(refsOf(client, caller)).toEqual(['notes/1', 'notes/2', 'tickets/7'])
    expect(count(client, 'system_automation_runs')).toBe(1)
  })

  test('without a caller, deletes the run, and its refs go with it by cascade', async () => {
    const { client, db } = database()
    const { caller, callee } = await callerAndCallee(db)
    await withRepo(db, (repo) => repo.deleteRun(callee))
    expect(refsOf(client, caller)).toEqual([])
    expect(count(client, 'system_automation_run_refs')).toBe(0)
  })
})

describe('handRunRefs', () => {
  test('indexes refs against a caller that is there, and nothing against one that is gone', async () => {
    const { client, db } = database()
    const { caller } = await callerAndCallee(db)
    await withRepo(db, (repo) =>
      repo.handRunRefs(caller, { refs: [{ table: 'notes', record: '9' }] })
    )
    await withRepo(db, (repo) =>
      repo.handRunRefs('gone', { refs: [{ table: 'notes', record: '9' }] })
    )
    expect(refsOf(client, caller)).toEqual(['notes/9'])
    // The two refs and the mark of the run called, and the one handed over
    expect(count(client, 'system_automation_run_refs')).toBe(4)
  })
})
