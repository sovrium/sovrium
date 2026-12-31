/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The undo of a run's writes puts back what the record held before the run,
 * as it was stored. It goes through no write road, so the write rules never
 * judge it: a date and time or a time an older version stored that names no
 * real moment is restored as it was, never refused and never rewritten.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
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
  name: 'reception',
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'visitor', type: 'single-line-text' },
        { id: 2, name: 'arrived_at', type: 'datetime' },
        { id: 3, name: 'desk_opens_at', type: 'time' },
      ],
    },
  ],
} as unknown as App

/** Values an older version stored on SQLite that the write rules now refuse. */
const STORED_BEFORE = {
  visitor: 'Noah Lambert',
  arrived_at: '2026-03-01 25:00',
  desk_opens_at: '10:61',
  updated_at: 't0',
}

/** What a run wrote over them, journalled. */
const WRITTEN_BY_RUN = {
  visitor: 'Noah Lambert',
  arrived_at: '2026-03-01T10:00:00.000Z',
  desk_opens_at: '10:00:00',
  updated_at: 't1',
}

/** A visit a run corrected, its write journalled with the values it replaced. */
const database = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    'CREATE TABLE visits (id INTEGER PRIMARY KEY AUTOINCREMENT, visitor TEXT, arrived_at TEXT, desk_opens_at TEXT, updated_at TEXT, deleted_at TEXT, deleted_by TEXT)'
  )
  client.run(
    'INSERT INTO visits (visitor, arrived_at, desk_opens_at, updated_at) VALUES (?, ?, ?, ?)',
    [
      WRITTEN_BY_RUN.visitor,
      WRITTEN_BY_RUN.arrived_at,
      WRITTEN_BY_RUN.desk_opens_at,
      WRITTEN_BY_RUN.updated_at,
    ]
  )
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES ('run-1', 'a1', 'failed', 0)`
  )
  const previous = JSON.stringify({ before: STORED_BEFORE, after: WRITTEN_BY_RUN })
  client.run(
    `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
     VALUES ('e1', 'run-1', 1, 'visits', '1', 'update', ?, ?, 0)`,
    [previous, previous.length]
  )
  const db = orm as unknown as PortableDb
  const store = {
    listRunWrites: runWriteJournalMembers.listRunWrites(db, sqlite),
    clearRunWrites: runWriteJournalMembers.clearRunWrites(db, sqlite),
    undoRecordWrite: runWriteJournalMembers.undoRecordWrite(db, sqlite),
  } as unknown as RunWriteJournalMethods
  return { client, store }
}

describe('an undo restoring values the write rules refuse', () => {
  test('puts back a stored date and time and a stored time that name no real moment, as stored', async () => {
    const { client, store } = database()

    const tally = await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))

    expect(tally).toEqual({ undone: 1, left: [] })
    expect(
      client
        .query<Record<string, unknown>, []>(
          'SELECT visitor, arrived_at, desk_opens_at, updated_at FROM visits'
        )
        .get()
    ).toEqual(STORED_BEFORE)
  })
})
