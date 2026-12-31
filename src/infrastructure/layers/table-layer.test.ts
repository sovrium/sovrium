/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Data, Effect, Exit } from 'effect'
import { Database, dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { withTransaction } from '@/infrastructure/database/transaction'
import { inOneTableUnit } from './table-layer'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The seeder's unit, pinned on a real SQLite file: N rows, each written in a
 * transaction of its own as a record create writes it, cost ONE outer
 * transaction (one `BEGIN`, one `COMMIT`) with a savepoint per row — not N
 * commits — and a row refused anywhere keeps none of them.
 */

class Refused extends Data.TaggedError('Refused')<{ readonly cause: unknown }> {}

/** One row written as a record create writes it: its own transaction over the `Database` in scope. */
const addRow = (body: string) =>
  Effect.flatMap(Database, ({ client, dialect }) =>
    withTransaction(
      client,
      (tx) =>
        Effect.tryPromise({
          try: () => executeRawOn(dialect.kind, tx, sql`INSERT INTO rows (body) VALUES (${body})`),
          catch: (cause) => new Refused({ cause }),
        }),
      (cause) => (cause instanceof Refused ? cause : new Refused({ cause }))
    )
  )

describe('inOneTableUnit', () => {
  let dir = ''
  let sqlite: BunSqlite | undefined
  let statements: string[] = []
  let database: DatabaseService | undefined

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sovrium-table-unit-'))
    sqlite = new BunSqlite(join(dir, 'app.db'), { create: true })
    sqlite.run('PRAGMA journal_mode = WAL')
    sqlite.run('CREATE TABLE rows (id INTEGER PRIMARY KEY, body TEXT NOT NULL UNIQUE)')
    statements = []
    const raw = sqlite
    const run = raw.run.bind(raw)
    // The connection's own BEGIN/COMMIT go through `run`: record them.
    raw.run = ((query: string, ...rest: never[]) => {
      statements = [...statements, query]
      return run(query, ...rest)
    }) as typeof raw.run
    database = {
      client: makeSerializedSqliteClient(raw, {
        logQuery: (query) => {
          statements = [...statements, query]
        },
      }) as unknown as PortableDb,
      dialect: dialectOf('sqlite'),
    }
  })

  afterEach(() => {
    sqlite?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const runUnit = (bodies: readonly string[]) =>
    Effect.runPromiseExit(
      inOneTableUnit(database!)(Effect.forEach(bodies, addRow, { discard: true })).pipe(
        Effect.provideService(Database, database!)
      )
    )
  const count = (pattern: RegExp) => statements.filter((query) => pattern.test(query)).length
  const stored = () => sqlite!.query('SELECT body FROM rows ORDER BY id').all()

  test('five rows cost one transaction, each row a savepoint of it', async () => {
    const exit = await runUnit(['a', 'b', 'c', 'd', 'e'])
    expect(Exit.isSuccess(exit)).toBe(true)
    expect(count(/^BEGIN\b/i)).toBe(1)
    expect(count(/^COMMIT\b/i)).toBe(1)
    expect(count(/^savepoint\b/i)).toBe(5)
    expect(stored()).toHaveLength(5)
  })

  test('a row refused mid-way keeps none of the rows', async () => {
    const exit = await runUnit(['a', 'b', 'a', 'd'])
    expect(Exit.isFailure(exit)).toBe(true)
    expect(count(/^BEGIN\b/i)).toBe(1)
    expect(count(/^ROLLBACK$/i)).toBe(1)
    expect(stored()).toEqual([])
  })
})
