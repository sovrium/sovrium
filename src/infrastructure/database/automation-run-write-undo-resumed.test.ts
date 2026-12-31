/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An undo of a run's journal that stops between two writes of one record, and
 * is resumed by a fresh pass (a later sweep) or taken over by another undoer,
 * on a record whose update stamp a trigger sets again: the older write must
 * still be compared with the stamp the first undo left, or it is left undone.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { AutomationRunDatabaseError } from '@/application/ports/repositories/automations/automation-run-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { undoRunWrites } from '@/application/use-cases/automations/run/undo-run-writes'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runWriteJournalMembers } from '@/infrastructure/database/repositories/automations/automation-run-write-journal-repository-live'
import type { RunWriteJournalMethods } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** No write undone here carried a file: the repository is never asked. */
const NO_FILES = {} as unknown as TableRepository['Service']

const undoing = (input: Parameters<typeof undoRunWrites>[0]) =>
  undoRunWrites(input).pipe(
    Effect.provideService(TableRepository, NO_FILES),
    withinReach(NEUTRAL_REACH)
  )

const sqlite = dialectOf('sqlite')

const APP = {
  name: 'atelier',
  tables: [{ id: 1, name: 'stock', fields: [{ id: 1, name: 'item', type: 'single-line-text' }] }],
} as unknown as App

/**
 * A stock record a run updated twice ('t0' -> 't1' -> 't2'), each write
 * journalled; a trigger stamps 't3' whenever an update sets 't1' back.
 */
const database = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    'CREATE TABLE stock (id INTEGER PRIMARY KEY AUTOINCREMENT, item TEXT, updated_at TEXT, deleted_at TEXT, deleted_by TEXT)'
  )
  client.run(`CREATE TRIGGER stamp AFTER UPDATE ON stock FOR EACH ROW
    WHEN NEW.updated_at = 't1'
    BEGIN UPDATE stock SET updated_at = 't3' WHERE rowid = NEW.rowid; END`)
  client.run(`INSERT INTO stock (item, updated_at) VALUES ('Oak shelf, v2', 't2')`)
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES ('run-1', 'a1', 'failed', 0)`
  )
  const journal = (id: string, seq: number, previous: unknown) => {
    const text = JSON.stringify(previous)
    client.run(
      `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
       VALUES (?, 'run-1', ?, 'stock', '1', 'update', ?, ?, 0)`,
      [id, seq, text, text.length]
    )
  }
  journal('e1', 1, {
    before: { item: 'Oak shelf', updated_at: 't0' },
    after: { item: 'Oak shelf, v1', updated_at: 't1' },
  })
  journal('e2', 2, {
    before: { item: 'Oak shelf, v1', updated_at: 't1' },
    after: { item: 'Oak shelf, v2', updated_at: 't2' },
  })
  const db = orm as unknown as PortableDb
  const store = {
    listRunWrites: runWriteJournalMembers.listRunWrites(db, sqlite),
    clearRunWrites: runWriteJournalMembers.clearRunWrites(db, sqlite),
    undoRecordWrite: runWriteJournalMembers.undoRecordWrite(db, sqlite),
  } as unknown as RunWriteJournalMethods
  return { client, store }
}

/** `store`, its undo of entry `e1` cut short as a server stopping would. */
const cutBefore = (store: RunWriteJournalMethods): RunWriteJournalMethods => ({
  ...store,
  undoRecordWrite: (input) =>
    input.entryId === 'e1' ? Effect.die('the server stopped') : store.undoRecordWrite(input),
})

const record = (client: SqliteDatabase) =>
  client.query<Record<string, unknown>, []>('SELECT item, updated_at FROM stock').get()

const entriesLeft = (client: SqliteDatabase) =>
  client.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM system_automation_run_writes').get()?.n

describe('an undo cut between two writes of one record its undo stamped again', () => {
  test('resumed in a fresh pass: both writes undone, the record as before the run', async () => {
    const { client, store } = database()
    const cut = await Effect.runPromiseExit(
      undoing({ store: cutBefore(store), runId: 'run-1', app: APP })
    )
    expect(cut._tag).toBe('Failure')
    expect(record(client)).toEqual({ item: 'Oak shelf, v1', updated_at: 't3' })
    expect(entriesLeft(client)).toBe(1)

    const tally = await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))

    expect(tally).toEqual({ undone: 1, left: [] })
    expect(record(client)).toEqual({ item: 'Oak shelf', updated_at: 't0' })
    expect(entriesLeft(client)).toBe(0)
  })

  test('taken over by a second undoer that read the journal first: each write undone once', async () => {
    const { client, store } = database()
    const stale = await Effect.runPromise(store.listRunWrites({ runId: 'run-1' }))
    const reads = { count: 0 }
    const second: RunWriteJournalMethods = {
      ...store,
      // Its first read is the one made before the first undoer's pass.
      listRunWrites: (input) =>
        reads.count++ === 0 ? Effect.succeed(stale) : store.listRunWrites(input),
    }
    await Effect.runPromiseExit(undoing({ store: cutBefore(store), runId: 'run-1', app: APP }))

    const tally = await Effect.runPromise(undoing({ store: second, runId: 'run-1', app: APP }))

    expect(tally).toEqual({ undone: 1, left: [] })
    expect(record(client)).toEqual({ item: 'Oak shelf', updated_at: 't0' })
    expect(entriesLeft(client)).toBe(0)
  })

  test('a second undoer that cannot read the journal again still undoes, or names, what it read first', async () => {
    const { client, store } = database()
    const stale = await Effect.runPromise(store.listRunWrites({ runId: 'run-1' }))
    const reads = { count: 0 }
    const second: RunWriteJournalMethods = {
      ...store,
      listRunWrites: () =>
        reads.count++ === 0
          ? Effect.succeed(stale)
          : Effect.fail(new AutomationRunDatabaseError({ cause: 'the database went away' })),
    }
    await Effect.runPromiseExit(undoing({ store: cutBefore(store), runId: 'run-1', app: APP }))

    const tally = await Effect.runPromise(undoing({ store: second, runId: 'run-1', app: APP }))

    // The older write, compared as first read, is named left: never dropped unseen.
    expect(tally).toEqual({ undone: 0, left: [{ tableName: 'stock', recordId: '1' }] })
    expect(reads.count).toBe(2)
    expect(entriesLeft(client)).toBe(0)
  })

  test('an entry taken by another undoer with no older write of its record is not read again', async () => {
    const { store } = database()
    const stale = await Effect.runPromise(store.listRunWrites({ runId: 'run-1' }))
    await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))
    const reads = { count: 0 }
    const second: RunWriteJournalMethods = {
      ...store,
      listRunWrites: () => {
        reads.count++
        return Effect.succeed(stale.filter((entry) => entry.id === 'e2'))
      },
    }

    const tally = await Effect.runPromise(undoing({ store: second, runId: 'run-1', app: APP }))

    expect(tally).toEqual({ undone: 0, left: [] })
    expect(reads.count).toBe(1)
  })
})
