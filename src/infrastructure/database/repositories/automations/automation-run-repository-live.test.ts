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
import {
  AutomationRunRepository,
  type CreateRunInput,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import {
  AutomationRunRepositoryLive,
  writesBesideTheRunRow,
} from './automation-run-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * A queued run is its row alone, written by one INSERT that opens no
 * transaction (a schedule's run is counted per transaction); a run written
 * with its steps or its refs is one transaction, so all of it lands or none.
 */

/** A migrated in-memory database whose client counts the transactions opened on it. */
const countingDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite'),
  })
  // The client a server runs on: its transactions are serialised and atomic across awaits.
  const served = makeSerializedSqliteClient(client, { logQuery: () => undefined })
  const opened = { transactions: 0 }
  const db = new Proxy(served, {
    get: (target, property, receiver) => {
      if (property === 'transaction') opened.transactions += 1
      return Reflect.get(target, property, receiver)
    },
  }) as unknown as PortableDb
  return { client, db, opened }
}

const create = (db: PortableDb, input: CreateRunInput) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const runs = yield* AutomationRunRepository
      return yield* runs.create(input)
    }).pipe(
      Effect.provide(AutomationRunRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') }),
      Effect.provideService(RunOwner, {
        name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa',
      })
    )
  )

const finalise = (
  db: PortableDb,
  input: Parameters<(typeof AutomationRunRepository.Service)['finaliseRun']>[0]
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const runs = yield* AutomationRunRepository
      return yield* runs.finaliseRun(input)
    }).pipe(
      Effect.provide(AutomationRunRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') }),
      Effect.provideService(RunOwner, {
        name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa',
      })
    )
  )

const count = (client: SqliteDatabase, table: string): number =>
  (client.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

describe('writesBesideTheRunRow', () => {
  test('a queued run with no steps and no refs is its row alone', () => {
    expect(writesBesideTheRunRow({ automationId: 'a1', status: 'queued' })).toBe(false)
    expect(
      writesBesideTheRunRow({ automationId: 'a1', status: 'queued', steps: [], refs: [] })
    ).toBe(false)
  })

  test('steps, refs or inherited refs make it more than one statement', () => {
    const step = { actionName: 'list', stepIndex: 0, status: 'success' }
    expect(writesBesideTheRunRow({ automationId: 'a1', status: 'success', steps: [step] })).toBe(
      true
    )
    expect(
      writesBesideTheRunRow({
        automationId: 'a1',
        status: 'queued',
        refs: [{ table: 'tickets', record: '7' }],
      })
    ).toBe(true)
    expect(
      writesBesideTheRunRow({ automationId: 'a1', status: 'queued', refsFromRuns: ['r0'] })
    ).toBe(true)
  })
})

describe('AutomationRunRepository.create', () => {
  test('a queued run is one INSERT, in no transaction', async () => {
    const { client, db, opened } = countingDatabase()
    const run = await create(db, { automationId: 'a1', status: 'queued' })
    expect(run.status).toBe('queued')
    expect(count(client, 'system_automation_runs')).toBe(1)
    expect(opened.transactions).toBe(0)
  })

  test('a run with its steps and refs is written in one transaction', async () => {
    const { client, db, opened } = countingDatabase()
    await create(db, {
      automationId: 'a1',
      status: 'success',
      steps: [{ actionName: 'list', stepIndex: 0, status: 'success' }],
      refs: [{ table: 'tickets', record: '7' }],
    })
    expect(opened.transactions).toBe(1)
    expect(count(client, 'system_automation_runs')).toBe(1)
    expect(count(client, 'system_automation_run_steps')).toBe(1)
    // The ref, and the mark saying who the run names was indexed
    expect(count(client, 'system_automation_run_refs')).toBe(2)
  })

  test('a step that cannot be written takes its run row back with it', async () => {
    const { client, db } = countingDatabase()
    client.run(
      "CREATE TRIGGER refuse_steps BEFORE INSERT ON system_automation_run_steps BEGIN SELECT RAISE(ABORT, 'no steps'); END"
    )
    const written = create(db, {
      automationId: 'a1',
      status: 'success',
      steps: [{ actionName: 'list', stepIndex: 0, status: 'success' }],
    })
    await expect(written).rejects.toBeDefined()
    expect(count(client, 'system_automation_runs')).toBe(0)
  })
})

const statusOf = (client: SqliteDatabase, id: string): string | undefined =>
  (
    client.query('SELECT status FROM system_automation_runs WHERE id = ?').get(id) as
      { status: string } | undefined
  )?.status

describe('AutomationRunRepository.finaliseRun', () => {
  const ended = {
    status: 'completed',
    completedAt: new Date('2026-12-08T09:00:01Z'),
    steps: [{ actionName: 'summarise', stepIndex: 0, status: 'success' }],
    refs: [{ table: 'orders', record: '42' }],
  }

  test('a run ending with its steps and refs is written in one transaction', async () => {
    const { client, db, opened } = countingDatabase()
    const run = await create(db, { automationId: 'a1', status: 'running' })
    const finalised = await finalise(db, { id: run.id, ...ended })
    expect(finalised?.status).toBe('completed')
    expect(opened.transactions).toBe(1)
    expect(count(client, 'system_automation_run_steps')).toBe(1)
    // The ref, and the mark saying who the run names was indexed
    expect(count(client, 'system_automation_run_refs')).toBe(2)
  })

  test('a run ending with neither is one UPDATE, in no transaction', async () => {
    const { client, db, opened } = countingDatabase()
    const run = await create(db, { automationId: 'a1', status: 'running' })
    await finalise(db, { id: run.id, status: 'completed' })
    expect(opened.transactions).toBe(0)
    expect(statusOf(client, run.id)).toBe('completed')
  })

  test('steps that cannot be written leave the status unchanged and write no refs', async () => {
    const { client, db } = countingDatabase()
    const run = await create(db, { automationId: 'a1', status: 'running' })
    client.run(
      "CREATE TRIGGER refuse_steps BEFORE INSERT ON system_automation_run_steps BEGIN SELECT RAISE(ABORT, 'no steps'); END"
    )
    await expect(finalise(db, { id: run.id, ...ended })).rejects.toBeDefined()
    expect(statusOf(client, run.id)).toBe('running')
    expect(count(client, 'system_automation_run_steps')).toBe(0)
    expect(count(client, 'system_automation_run_refs')).toBe(0)
  })
})
