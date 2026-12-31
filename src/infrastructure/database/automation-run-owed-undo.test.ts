/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs whose undo is still owed, as the journal answers them on SQLite: an
 * ended run with entries left, never a run under way, and, when a sweep spares
 * the runs closed lately, only those closed before.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runWriteJournalMembers } from '@/infrastructure/database/repositories/automations/automation-run-write-journal-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const NOW = Date.UTC(2026, 11, 11, 9, 0, 0)

const database = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('a1', 'restock', '{}', '[]', 0, 0)`
  )
  const run = (id: string, status: string, completedAt: number | null) => {
    client.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, created_at, completed_at) VALUES (?, 'a1', ?, 0, ?)`,
      [id, status, completedAt]
    )
    client.run(
      `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
       VALUES (?, ?, 1, 'stock', '1', 'update', '{}', 2, 0)`,
      [`entry-of-${id}`, id]
    )
  }
  run('closed-long-ago', 'failed', NOW - 10 * 60_000)
  run('closed-just-now', 'timed-out', NOW - 5000)
  run('closed-unstamped', 'completed', null)
  run('under-way', 'running', null)
  return runWriteJournalMembers.endedRunsOwingUndo(
    orm as unknown as PortableDb,
    dialectOf('sqlite')
  )
}

const ids = (runs: ReadonlyArray<{ readonly id: string }>) => runs.map((run) => run.id).toSorted()

test('every ended run with entries left, never one under way', async () => {
  const owed = await Effect.runPromise(database()())
  expect(ids(owed)).toEqual(['closed-just-now', 'closed-long-ago', 'closed-unstamped'])
  expect(owed.find((run) => run.id === 'closed-long-ago')).toEqual({
    id: 'closed-long-ago',
    automationName: 'restock',
    status: 'failed',
  })
})

test('with `closedBefore`, a run closed since is spared', async () => {
  const owed = await Effect.runPromise(database()({ closedBefore: new Date(NOW - 60_000) }))
  expect(ids(owed)).toEqual(['closed-long-ago', 'closed-unstamped'])
})
