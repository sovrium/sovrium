/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A server that lost a run (another server or a sweep closed it, and the
 * stalled server stops it as cancelled) must not forget its write journal: the
 * road that closed it still owes the undo. Its settle hands the forget to its
 * end, which lands only while the server still owns the run, so the entries
 * stay; the next sweep undoes them once. On a real SQLite database migrated by
 * the shipped migrations.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { RunOwner } from '@/application/ports/services/run-owner'
import { buildRunWriteJournal } from '@/application/use-cases/automations/run/run-write-journal'
import {
  settleOwedUndos,
  settleWriteJournal,
} from '@/application/use-cases/automations/run/settle-write-journal'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AutomationRunRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-run-repository-live'
import { runWriteJournalMembers } from '@/infrastructure/database/repositories/automations/automation-run-write-journal-repository-live'
import type { RunAccumulator, StepContext } from '@/application/use-cases/automations/run/types'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** No write undone here carried a file: the repository is never asked. */
const NO_FILES = {} as unknown as TableRepository['Service']

const sqlite = dialectOf('sqlite')

/** The stalled server, and the peer that took its run. */
const STALLED = '0123456789abcdef.00000000000000aa.0000000000000001'
const PEER = '0123456789abcdef.00000000000000bb.0000000000000002'

const APP = {
  name: 'corner-shop',
  tables: [{ id: 1, name: 'stock', fields: [{ id: 1, name: 'reserved', type: 'number' }] }],
  automations: [
    { name: 'restock', triggers: [{ type: 'manual' }], onFailure: 'rollback', actions: [] },
  ],
} as unknown as App

/** A run of `restock` owned by `owner`, which reserved 6 on stock record 1, journalled. */
const database = (run: { readonly status: string; readonly owner: string | null }) => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    'CREATE TABLE stock (id INTEGER PRIMARY KEY AUTOINCREMENT, reserved REAL, deleted_at TEXT, deleted_by TEXT)'
  )
  client.run(`INSERT INTO stock (reserved) VALUES (6)`)
  client.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('a1', 'restock', '{}', '[]', 0, 0)`
  )
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at, owner_server) VALUES ('run-1', 'a1', ?, 0, ?)`,
    [run.status, run.owner]
  )
  const previous = JSON.stringify({ before: { reserved: 0 }, after: { reserved: 6 } })
  client.run(
    `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
     VALUES ('e1', 'run-1', 1, 'stock', '1', 'update', ?, ?, 0)`,
    [previous, previous.length]
  )
  const db = orm as unknown as PortableDb
  const store = Object.fromEntries(
    Object.entries(runWriteJournalMembers).map(([name, member]) => [name, member(db, sqlite)])
  ) as unknown as AutomationRunRepository['Service']
  return { client, db, store }
}

const audited: unknown[] = []
const AUDIT = {
  append: (entry: unknown) => Effect.sync(() => void audited.push(entry)),
} as unknown as AuditLogRepository['Service']

/**
 * The stalled server's own end of the run: stopped, so it reads as cancelled
 * there; its settle hands the journal's forget to the end it then writes.
 */
const stalledEnds = async (db: PortableDb, store: AutomationRunRepository['Service']) => {
  const journal = buildRunWriteJournal(store, 'run-1', {}, { tables: APP.tables, owner: STALLED })
  const ctx = { writeJournal: journal, app: APP, automation: { name: 'restock' } }
  const ended = { runStatus: 'failure' } as unknown as RunAccumulator
  const scheduler = {
    isCancelled: () => Effect.succeed(true),
  } as unknown as AutomationScheduler['Service']
  const settled = await Effect.runPromise(
    settleWriteJournal(ctx as unknown as StepContext, ended).pipe(
      Effect.provideService(AutomationScheduler, scheduler),
      Effect.provideService(TableRepository, NO_FILES),
      Effect.provideService(AuditLogRepository, AUDIT),
      withinReach(NEUTRAL_REACH)
    )
  )
  expect(settled.forgetsWrites).toEqual({ owner: STALLED })
  const { forgetsWrites } = settled
  return Effect.runPromise(
    AutomationRunRepository.use((runs) =>
      runs.finaliseRun({
        id: 'run-1',
        status: 'cancelled',
        ...(forgetsWrites && { forgetWrites: forgetsWrites }),
      })
    ).pipe(
      Effect.provide(AutomationRunRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: sqlite }),
      Effect.provideService(RunOwner, { name: STALLED })
    )
  )
}

const entries = (client: SqliteDatabase) =>
  client.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM system_automation_run_writes').get()?.n

const status = (client: SqliteDatabase) =>
  client.query<{ status: string }, []>('SELECT status FROM system_automation_runs').get()?.status

const reserved = (client: SqliteDatabase) =>
  client.query<{ reserved: number }, []>('SELECT reserved FROM stock').get()?.reserved

describe('a run taken away from a stalled server', () => {
  test('its settle leaves the journal, and the next sweep undoes the write once', async () => {
    // A peer closed the run as interrupted: failed, owned by no server any more.
    const { client, db, store } = database({ status: 'failed', owner: null })

    expect(await stalledEnds(db, store)).toBeUndefined()
    expect(entries(client)).toBe(1)

    const settled = await Effect.runPromise(
      settleOwedUndos(APP).pipe(
        Effect.provideService(AutomationRunRepository, store),
        Effect.provideService(TableRepository, NO_FILES),
        Effect.provideService(AuditLogRepository, AUDIT)
      )
    )
    expect(settled).toEqual(['run-1'])
    expect(reserved(client)).toBe(0)
    expect(entries(client)).toBe(0)
    // A second sweep finds nothing owed and changes nothing.
    expect(
      await Effect.runPromise(
        settleOwedUndos(APP).pipe(
          Effect.provideService(AutomationRunRepository, store),
          Effect.provideService(TableRepository, NO_FILES)
        )
      )
    ).toEqual([])
  })

  test('taken over by a peer still running it: the journal is the peer’s, left too', async () => {
    const { client, db, store } = database({ status: 'running', owner: PEER })
    expect(await stalledEnds(db, store)).toBeUndefined()
    expect(entries(client)).toBe(1)
    expect(status(client)).toBe('running')
  })

  test('a run this server still owns, cancelled here, forgets its journal', async () => {
    const { client, db, store } = database({ status: 'cancelled', owner: STALLED })
    expect((await stalledEnds(db, store))?.status).toBe('cancelled')
    expect(entries(client)).toBe(0)
    expect(reserved(client)).toBe(6)
  })
})
