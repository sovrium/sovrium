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
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runOutcomeMembers } from './automation-run-outcome-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * A migrated in-memory SQLite a stopped server left: a queued run an opening
 * still marks, a queued run nothing marks, and a running run whose stale mark
 * a failed claim left behind.
 */
const stoppedServer = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES
       ('opening-run', 'a1', 'queued', 0), ('plain-run', 'a1', 'queued', 0),
       ('claimed-run', 'a1', 'running', 0)`
  )
  client.run(
    `INSERT INTO system_form_openings (form_name, opening_key, at, is_open) VALUES
       ('survey', 'run:opening-run', 0, 0), ('survey', 'run:claimed-run', 0, 0)`
  )
  return { client, db: orm as unknown as PortableDb }
}

const statusOf = (client: SqliteDatabase, id: string) =>
  client.query(`SELECT status FROM system_automation_runs WHERE id = ?`).get(id)

describe('the boot reaper and the runs an opening queued', () => {
  test('a queued run an opening still marks is left for the next sweep to start', async () => {
    const { client, db } = stoppedServer()
    const closed = await Effect.runPromise(
      runOutcomeMembers.failOrphanedRuns(db, dialectOf('sqlite'), {
        name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa',
      })({
        startedBefore: new Date(10),
        error: 'interrupted',
      })
    )
    expect(closed.map((run) => run.id).toSorted()).toEqual(['claimed-run', 'plain-run'])
    expect(statusOf(client, 'opening-run')).toEqual({ status: 'queued' })
    expect(statusOf(client, 'plain-run')).toEqual({ status: 'failed' })
    expect(statusOf(client, 'claimed-run')).toEqual({ status: 'failed' })
  })
})
