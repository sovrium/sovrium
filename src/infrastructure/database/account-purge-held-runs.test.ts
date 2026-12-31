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
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { discardHeldRunsOfErased } from './account-purge-held-runs'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/** A migrated in-memory SQLite: run-1 is held on contracts/1, run-2 on contracts/2. */
const heldOnContracts = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, trigger_data, created_at) VALUES
       ('run-1', 'a1', 'held', '{"record":{"id":1}}', 0), ('run-2', 'a1', 'held', '{"record":{"id":2}}', 0)`
  )
  client.run(
    `INSERT INTO system_automation_run_refs (run_id, table_name, record_id) VALUES
       ('run-1', 'contracts', '1'), ('run-2', 'contracts', '2')`
  )
  return { client, tx: orm as unknown as PortableTx }
}

/** The most values any one statement on `client` binds, from now on. */
const watchBoundValues = (client: SqliteDatabase) => {
  const counts: number[] = []
  const query = client.query.bind(client)
  client.query = ((statement: string, ...rest: unknown[]) => {
    counts.push(statement.split('?').length - 1)
    return (query as (...args: unknown[]) => unknown)(statement, ...rest)
  }) as typeof client.query
  return () => Math.max(0, ...counts)
}

const statusOf = (client: SqliteDatabase) =>
  client.query('SELECT id, status, trigger_data FROM system_automation_runs ORDER BY id').all()

describe('discardHeldRunsOfErased', () => {
  test('discards the held run reading an erased record, slice by slice past 70,000 ids', async () => {
    const { client, tx } = heldOnContracts()
    const ids = Array.from({ length: 70_000 }, (_, index) => String(index + 3))
    const mostBound = watchBoundValues(client)
    const discarded = await discardHeldRunsOfErased(
      { tx, dialect: dialectOf('sqlite') },
      'someone-else',
      new Map([['contracts', new Set([...ids, '1'])]])
    )
    expect(discarded).toBe(1)
    expect(mostBound()).toBeLessThanOrEqual(510)
    expect(statusOf(client)).toEqual([
      { id: 'run-1', status: 'cancelled', trigger_data: null },
      { id: 'run-2', status: 'held', trigger_data: '{"record":{"id":2}}' },
    ])
  })

  test('cancels the pending approval request the burst raised on a discarded run', async () => {
    const { client, tx } = heldOnContracts()
    client.run(
      `INSERT INTO system_automation_approval_requests (id, run_id, step_index, status, created_at)
       VALUES ('q1', 'run-1', -1, 'pending', 0), ('q2', 'run-2', -1, 'pending', 0)`
    )
    await discardHeldRunsOfErased(
      { tx, dialect: dialectOf('sqlite') },
      'someone-else',
      new Map([['contracts', new Set(['1'])]])
    )
    expect(
      client.query('SELECT id, status FROM system_automation_approval_requests ORDER BY id').all()
    ).toEqual([
      { id: 'q1', status: 'cancelled' },
      { id: 'q2', status: 'pending' },
    ])
  })

  test('finds a held run on a table whose configured name holds capitals and a space', async () => {
    const { client, tx } = heldOnContracts()
    client.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, trigger_data, created_at)
       VALUES ('run-3', 'a1', 'held', '{"record":{"id":7}}', 0)`
    )
    client.run(
      `INSERT INTO system_automation_run_refs (run_id, table_name, record_id) VALUES ('run-3', 'Desk Notes', '7')`
    )
    const discarded = await discardHeldRunsOfErased(
      { tx, dialect: dialectOf('sqlite') },
      'someone-else',
      new Map([['desk_notes', new Set(['7'])]])
    )
    expect(discarded).toBe(1)
    expect(statusOf(client).map((row) => (row as { status: string }).status)).toEqual([
      'held',
      'held',
      'cancelled',
    ])
  })
})
