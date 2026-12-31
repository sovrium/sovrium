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
import { closeRequestsOnErasedRecords, requestsOnErasedRecords } from './account-purge-record-locks'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

const request = (table: string, recordId: string) => ({
  id: `${table}-${recordId}`,
  runId: 'r',
  table,
  recordId,
})

describe('requestsOnErasedRecords', () => {
  test('keeps the requests raised on a record the erasure reaches, its table compared as a relation', () => {
    const erased = new Map([
      ['open_deals', new Set(['7'])],
      ['contracts', new Set(['1'])],
    ])
    const reached = requestsOnErasedRecords(
      [request('Open Deals', '7'), request('contracts', '1'), request('contracts', '2')],
      erased
    )
    expect(reached.map((row) => row.id)).toEqual(['Open Deals-7', 'contracts-1'])
  })
})

/** A migrated in-memory SQLite: run-1 waits on a locking request on contracts/1, run-2 runs on. */
const frozenWithJournals = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES
       ('run-1', 'a1', 'waiting-approval', 0), ('run-2', 'a1', 'running', 0)`
  )
  client.run(
    `INSERT INTO system_automation_approval_requests (id, run_id, step_index, status, record_table, record_id, record_lock, created_at)
     VALUES ('q1', 'run-1', 0, 'pending', 'contracts', '1', 1, 0)`
  )
  client.run(
    `INSERT INTO system_automation_run_writes (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
     VALUES ('w1', 'run-1', 1, 'invoices', '9', 'update', '{}', 2, 0),
            ('w2', 'run-2', 1, 'invoices', '9', 'update', '{}', 2, 0)`
  )
  return { client, tx: orm as unknown as PortableTx }
}

describe('closeRequestsOnErasedRecords', () => {
  test('cancels the waiting run and deletes its write journal, leaving other runs’ journals', async () => {
    const { client, tx } = frozenWithJournals()
    const closed = await closeRequestsOnErasedRecords(
      { tx, dialect: dialectOf('sqlite') },
      new Map([['contracts', new Set(['1'])]])
    )
    expect(closed).toBe(1)
    expect(
      client.query(`SELECT status FROM system_automation_runs WHERE id = 'run-1'`).get()
    ).toEqual({ status: 'cancelled' })
    expect(
      client.query('SELECT run_id FROM system_automation_run_writes ORDER BY run_id').all()
    ).toEqual([{ run_id: 'run-2' }])
  })
})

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

describe('closeRequestsOnErasedRecords past one statement’s bound parameters', () => {
  test('reads the requests slice by slice, so an erasure reaching 70,000 records still closes them', async () => {
    const { client, tx } = frozenWithJournals()
    const ids = Array.from({ length: 70_000 }, (_, index) => String(index + 2))
    const mostBound = watchBoundValues(client)
    const closed = await closeRequestsOnErasedRecords(
      { tx, dialect: dialectOf('sqlite') },
      new Map([['contracts', new Set([...ids, '1'])]])
    )
    expect(closed).toBe(1)
    expect(mostBound()).toBeLessThanOrEqual(510)
    expect(
      client.query(`SELECT status FROM system_automation_approval_requests WHERE id = 'q1'`).get()
    ).toEqual({ status: 'cancelled' })
  })
})
