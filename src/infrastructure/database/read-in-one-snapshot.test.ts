/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as BunSqlite } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { InTransactionBody } from './drizzle/transaction-body-guard'
import { readInOneSnapshot, SNAPSHOT_READ_IN_TRANSACTION_BODY } from './read-in-one-snapshot'
import type { PortableDb } from './drizzle/db'

/** A SQLite client with no readers (`:memory:`), its statements logged. */
const ledger = () => {
  const connection = new BunSqlite(':memory:')
  connection.exec('CREATE TABLE sales (id INTEGER PRIMARY KEY, amount INTEGER)')
  connection.exec('INSERT INTO sales (amount) VALUES (12), (35)')
  const logged: string[] = []
  const client = makeSerializedSqliteClient(connection, {
    logQuery: (query: string) => {
      logged.push(query)
    },
  })
  return { connection, db: client as unknown as PortableDb, logged }
}

const asError = (error: unknown): Error => error as Error

describe('readInOneSnapshot', () => {
  test('on SQLite without readers, answers each statement in order, each logged once, and leaves no transaction open', async () => {
    const { connection, db, logged } = ledger()
    const rows = await Effect.runPromise(
      readInOneSnapshot(
        db,
        'sqlite',
        [sql`SELECT count(*) AS n FROM sales`, sql`SELECT sum(amount) AS total FROM sales`],
        asError
      )
    )
    expect(rows).toEqual([[{ n: 2 }], [{ total: 47 }]])
    expect(logged).toHaveLength(2)
    expect(connection.inTransaction).toBe(false)
  })

  test('without readers, a write inside it is undone: its transaction ends by rollback', async () => {
    const { connection, db } = ledger()
    await Effect.runPromise(
      readInOneSnapshot(db, 'sqlite', [sql`INSERT INTO sales (amount) VALUES (99)`], asError)
    )
    expect(connection.query('SELECT count(*) AS n FROM sales').get()).toEqual({ n: 2 })
  })

  test('is refused inside a transaction body, before any statement is sent', async () => {
    const { db, logged } = ledger()
    const outcome = await Effect.runPromise(
      readInOneSnapshot(db, 'sqlite', [sql`SELECT 1`], asError).pipe(
        Effect.provideService(InTransactionBody, true),
        Effect.flip
      )
    )
    expect(outcome.message).toBe(SNAPSHOT_READ_IN_TRANSACTION_BODY)
    expect(logged).toHaveLength(0)
  })

  test('on a client with no snapshot batch (PostgreSQL), runs the statements in one transaction', async () => {
    const log: string[] = []
    const runner = {
      execute: (query: unknown) => {
        log.push('statement')
        return [{ asked: query !== undefined }]
      },
    }
    const db = {
      transaction: async (body: (tx: unknown) => Promise<unknown>) => {
        log.push('BEGIN')
        const value = await body(runner)
        log.push('COMMIT')
        return value
      },
    } as unknown as PortableDb
    const rows = await Effect.runPromise(
      readInOneSnapshot(db, 'postgres', [sql`SELECT 1`, sql`SELECT 2`], asError)
    )
    expect(rows).toEqual([[{ asked: true }], [{ asked: true }]])
    expect(log).toEqual(['BEGIN', 'statement', 'statement', 'COMMIT'])
  })
})
