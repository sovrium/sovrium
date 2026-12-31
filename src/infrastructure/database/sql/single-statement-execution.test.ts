/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from './dialect-ddl'
import { executeSingleStatement } from './single-statement-execution'
import { prepareOneSqliteStatement } from './sqlite-statement-prepare'
import type { TransactionLike } from './sql-execution'

const directory = mkdtempSync(join(tmpdir(), 'sovrium-single-statement-'))
const client = new Database(join(directory, 'app.sqlite'))
const sqlite = sqliteTransactionLike(client)

afterAll(() => {
  client.close()
  rmSync(directory, { recursive: true, force: true })
})

const run = (tx: TransactionLike, sql: string) =>
  Effect.runPromise(Effect.result(executeSingleStatement(tx, sql)))
const tableExists = (name: string): boolean =>
  client.query(`SELECT 1 FROM sqlite_master WHERE name = ?`).all(name).length > 0

describe('executeSingleStatement on SQLite (a real file, the reading bypassed)', () => {
  test('runs one statement, and one ending with semicolons and a comment', async () => {
    expect((await run(sqlite, 'CREATE VIEW v AS SELECT 1 AS n'))._tag).toBe('Success')
    expect((await run(sqlite, 'CREATE VIEW w AS SELECT 1 AS n;; -- end'))._tag).toBe('Success')
    expect(tableExists('v')).toBe(true)
  })

  test.each([
    ['stray_marker', 'SELECT 1; CREATE TABLE stray_marker (n int)'],
    ['stray_dollar', 'SELECT 1 AS é$a$; CREATE TABLE stray_dollar (n int); SELECT 1 AS é$a$'],
    ['stray_sqlite_e', "SELECT e'\\' AS s; CREATE TABLE stray_sqlite_e (n int); --'"],
  ])('refuses a second statement and runs nothing of it (%s)', async (stray, input) => {
    const result = await run(sqlite, `CREATE VIEW refused_${stray} AS ${input}`)
    expect(result._tag).toBe('Failure')
    expect(tableExists(stray)).toBe(false)
    expect(tableExists(`refused_${stray}`)).toBe(false)
  })

  test.each([
    ['nul_after', 'CREATE VIEW v_nul_after AS SELECT 1 AS n;\u0000DROP TABLE nul_canary'],
    ['nul_inside', 'CREATE VIEW v_nul_inside AS SELECT 1 AS n\u0000; DROP TABLE nul_canary'],
  ])('refuses a text holding a NUL and runs nothing of it (%s)', async (shape, input) => {
    client.run('CREATE TABLE IF NOT EXISTS nul_canary (n int)')
    const result = await run(sqlite, input)
    expect(result._tag).toBe('Failure')
    expect(tableExists(`v_${shape}`)).toBe(false)
    expect(tableExists('nul_canary')).toBe(true)
    expect(prepareOneSqliteStatement(client, input)).toBeUndefined()
  })

  test('finalizes the prepared statement when running it fails', async () => {
    client.run('CREATE TABLE IF NOT EXISTS dup (n int)')
    client.run('INSERT INTO dup (n) VALUES (1), (1)')
    const finalized: string[] = []
    const spied = new Proxy(client, {
      get: (target, key) =>
        key === 'prepare'
          ? (sql: string) => {
              const statement = target.prepare(sql)
              const finalize = statement.finalize.bind(statement)
              return Object.assign(statement, {
                finalize: () => {
                  finalized.push(sql)
                  finalize()
                },
              })
            }
          : Reflect.get(target, key, target),
    })
    const create = 'CREATE UNIQUE INDEX dup_n ON dup (n)'
    const result = await run({ ...sqlite, sqliteClient: spied }, create)
    expect(result._tag).toBe('Failure')
    expect(finalized).toContain(create)
  })

  test('a carriage return keeps a -- comment open on SQLite: one statement, the stand-in never runs', async () => {
    await run(sqlite, 'CREATE VIEW cr_view AS SELECT 1 AS a --\r; CREATE TABLE stray_cr (n int)')
    expect(tableExists('stray_cr')).toBe(false)
  })

  test('refuses a text whose first word the engine does not write, without reaching the driver', async () => {
    const reached: string[] = []
    const spy: TransactionLike = {
      dialect: 'postgres',
      unsafe: async (sql) => {
        reached.push(sql)
        return []
      },
    }
    const result = await run(spy, "COPY t FROM PROGRAM 'true'")
    expect(result._tag).toBe('Failure')
    expect(reached).toEqual([])
  })

  test('passes GRANT and REVOKE to the driver, as one bound statement each', async () => {
    const reached: string[] = []
    const spy: TransactionLike = {
      dialect: 'postgres',
      unsafe: async (sql) => {
        reached.push(sql)
        return []
      },
    }
    const granted = await run(spy, 'GRANT USAGE ON SCHEMA "s" TO "r"')
    const revoked = await run(spy, 'REVOKE CREATE ON SCHEMA "s" FROM "r"')
    expect(granted._tag).toBe('Success')
    expect(revoked._tag).toBe('Success')
    expect(reached).toEqual([
      'GRANT USAGE ON SCHEMA "s" TO "r"',
      'REVOKE CREATE ON SCHEMA "s" FROM "r"',
    ])
  })

  test('never hands configuration text to the adapter unsafe path (and its exec fallback) on SQLite', async () => {
    const reached: string[] = []
    const spy: TransactionLike = {
      ...sqlite,
      unsafe: async (sql) => {
        reached.push(sql)
        return []
      },
    }
    await run(spy, 'CREATE VIEW fenced AS SELECT 1 AS n')
    await run(spy, 'CREATE VIEW fenced_two AS SELECT 1; CREATE TABLE stray_fenced (n int)')
    expect(reached).toEqual([])
    expect(tableExists('stray_fenced')).toBe(false)
  })

  test('binds one typed value on PostgreSQL, so the server parses before running', async () => {
    const seen: Array<readonly unknown[] | undefined> = []
    const spy: TransactionLike = {
      dialect: 'postgres',
      unsafe: async (_sql, params) => {
        seen.push(params)
        return []
      },
    }
    await run(spy, 'CREATE VIEW v AS SELECT 1 AS n')
    expect(seen).toEqual([[0]])
  })
})
