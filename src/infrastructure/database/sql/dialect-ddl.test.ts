/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  execEngineScript,
  nowEpochMsSqlLiteralOn,
  nowSqlLiteral,
  qualifiedAuthTable,
  qualifiedSystemTable,
  runSqliteSchemaTransaction,
  sqliteTransactionLike,
  stringAggExpression,
} from './dialect-ddl'
import { postgresTransactionLike } from './sql-execution'

/**
 * Dialect-flip pairs for the raw-SQL string helpers in `dialect-ddl.ts`:
 * `nowEpochMsSqlLiteralOn`, `stringAggExpression`, `qualifiedAuthTable` (also
 * locked by the FK constraint test; the helper-level test is here for
 * symmetry), `qualifiedSystemTable` and `nowSqlLiteral`.
 */

describe('qualifiedAuthTable', () => {
  test('postgres: emits auth.<name> (qualified schema reference)', () => {
    expect(qualifiedAuthTable('postgres', 'user')).toBe('auth.user')
    expect(qualifiedAuthTable('postgres', 'session')).toBe('auth.session')
  })

  test('sqlite: emits auth_<name> (flat-prefix table name)', () => {
    expect(qualifiedAuthTable('sqlite', 'user')).toBe('auth_user')
    expect(qualifiedAuthTable('sqlite', 'session')).toBe('auth_session')
  })
})

describe('qualifiedSystemTable', () => {
  test('postgres: emits system.<name>', () => {
    expect(qualifiedSystemTable('postgres', 'sovrium_bootstrap_tokens')).toBe(
      'system.sovrium_bootstrap_tokens'
    )
    expect(qualifiedSystemTable('postgres', 'schema_checksum')).toBe('system.schema_checksum')
  })

  test('sqlite: emits system_<name>', () => {
    expect(qualifiedSystemTable('sqlite', 'sovrium_bootstrap_tokens')).toBe(
      'system_sovrium_bootstrap_tokens'
    )
    expect(qualifiedSystemTable('sqlite', 'schema_checksum')).toBe('system_schema_checksum')
  })
})

describe('nowSqlLiteral — ISO-TEXT shape', () => {
  test('postgres: emits NOW()', () => {
    expect(nowSqlLiteral('postgres')).toBe('NOW()')
  })

  test('sqlite: emits strftime ISO-8601 form', () => {
    expect(nowSqlLiteral('sqlite')).toBe("strftime('%Y-%m-%dT%H:%M:%fZ','now')")
  })
})

describe('nowEpochMsSqlLiteralOn — INTEGER timestamp_ms shape', () => {
  // SQLite system-table mirror timestamp columns (e.g.
  // `system_sovrium_bootstrap_tokens.created_at`) are `integer('created_at', {
  // mode: 'timestamp_ms' })` — INTEGER, not ISO TEXT — so an INSERT path needs
  // an epoch-ms helper, not the ISO-TEXT `nowSqlLiteral` (which would write the
  // wrong shape).

  test('postgres: reuses NOW() (timestamptz accepts implicit conversion)', () => {
    expect(nowEpochMsSqlLiteralOn('postgres')).toBe('NOW()')
  })

  test('sqlite: emits CAST(strftime("%s","now") AS INTEGER) * 1000', () => {
    expect(nowEpochMsSqlLiteralOn('sqlite')).toBe("(CAST(strftime('%s','now') AS INTEGER) * 1000)")
  })

  test('sqlite output is INTEGER-shaped (no ISO-8601 text)', () => {
    const expr = nowEpochMsSqlLiteralOn('sqlite')
    expect(expr).not.toContain('%Y-%m-%d')
    expect(expr).not.toContain("T'")
    expect(expr).toContain('CAST')
    expect(expr).toContain('INTEGER')
    expect(expr).toContain('* 1000')
  })
})

describe('stringAggExpression', () => {
  // The lookup-VIEW SQL aggregates text with `STRING_AGG(col::TEXT, ', ' ORDER
  // BY col)`, a function SQLite does not have. This helper centralises the
  // dialect branch — PG keeps `STRING_AGG`, SQLite emits `group_concat`.

  describe('postgres', () => {
    test('emits STRING_AGG with TEXT cast and ORDER BY', () => {
      const expr = stringAggExpression('postgres', 'alias.col', ', ', 'alias.col')
      expect(expr).toBe("STRING_AGG(alias.col::TEXT, ', ' ORDER BY alias.col)")
    })

    test('omits ORDER BY when no orderByExpression supplied', () => {
      const expr = stringAggExpression('postgres', 'alias.col', ', ')
      expect(expr).toBe("STRING_AGG(alias.col::TEXT, ', ')")
    })
  })

  describe('sqlite', () => {
    test('emits group_concat with CAST(... AS TEXT) and ORDER BY after the separator (3.44+)', () => {
      const expr = stringAggExpression('sqlite', 'alias.col', ', ', 'alias.col')
      expect(expr).toBe("group_concat(CAST(alias.col AS TEXT), ', ' ORDER BY alias.col)")
    })

    test('joins with the separator, not SQLite default comma, when ordered', () => {
      const db = new Database(':memory:')
      db.run('CREATE TABLE t (col TEXT)')
      db.run("INSERT INTO t VALUES ('Charlie'), ('Alice'), ('Bob')")
      const expr = stringAggExpression('sqlite', 'col', ', ', 'col')
      const row = db.query(`SELECT ${expr} AS joined FROM t`).get() as { joined: string }
      db.close()
      expect(row.joined).toBe('Alice, Bob, Charlie')
    })

    test('omits ORDER BY when no orderByExpression supplied', () => {
      const expr = stringAggExpression('sqlite', 'alias.col', ', ')
      expect(expr).toBe("group_concat(CAST(alias.col AS TEXT), ', ')")
    })

    test('SQLite output never contains STRING_AGG or ::TEXT', () => {
      const expr = stringAggExpression('sqlite', 'alias.col', ', ', 'alias.col')
      expect(expr).not.toContain('STRING_AGG')
      expect(expr).not.toContain('::TEXT')
    })
  })
})

/**
 * `runSqliteSchemaTransaction` — foreign-key safety during a table recreate.
 *
 * The engine never emits `ALTER COLUMN` on SQLite (see
 * `generateColumnReshapeStatements` in
 * `../schema-migration/migration-statements`), so any column-affecting change is
 * reconciled by
 * `recreateTableWithDataEffect`: create temp, copy, `DROP TABLE` the original,
 * rename the temp into place. When the recreated table is a *referenced parent*,
 * the `DROP` orphans its children mid-transaction.
 *
 * These guard that path directly rather than through a spec. The E2E
 * schema-evolution suites cannot reach it: they drive the recreate with a
 * currency `precision` change, which on SQLite generates byte-identical DDL
 * (`NUMERIC` has no `(p,s)` form), so the migrate path correctly skips the
 * recreate and the FK sequence never runs. The pragma choice is therefore
 * pinned here, at the only layer that can fail.
 *
 * The table below is the measured behaviour of each candidate pragma against a
 * parent DROP with N child rows — `defer_foreign_keys` postpones the check to
 * COMMIT but does not exempt statements from it, and `foreign_keys` is a silent
 * no-op once a transaction is open:
 *
 *   pragma                          | 0 rows | 1 row | 5 rows
 *   --------------------------------|--------|-------|-------
 *   defer_foreign_keys = ON         |   OK   | FAIL  | FAIL
 *   foreign_keys = OFF inside txn   |   OK   | FAIL  | FAIL
 *   foreign_keys = OFF before BEGIN |   OK   |  OK   |  OK
 */

/** A `customers` parent referenced by `invoices`, with `childRows` children. */
const seedFkGraph = (db: Database, childRows: number): void => {
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT)')
  db.exec(
    'CREATE TABLE invoices (id INTEGER PRIMARY KEY, reference TEXT, customer INTEGER REFERENCES customers(id))'
  )
  db.exec(`INSERT INTO customers (name) VALUES ('Northwind Traders')`)
  Array.from({ length: childRows }).forEach((_unused, index) =>
    db.exec(`INSERT INTO invoices (reference, customer) VALUES ('INV-${index}', 1)`)
  )
}

/** The exact statement sequence `recreateTableWithDataEffect` emits. */
const recreateParent = async (tx: { unsafe: (sql: string) => Promise<unknown> }): Promise<void> => {
  await tx.unsafe('CREATE TABLE customers_migration_temp (id INTEGER PRIMARY KEY, name TEXT)')
  await tx.unsafe('INSERT INTO customers_migration_temp (id, name) SELECT id, name FROM customers')
  await tx.unsafe('DROP TABLE customers')
  await tx.unsafe('ALTER TABLE customers_migration_temp RENAME TO customers')
}

describe('runSqliteSchemaTransaction: foreign-key safety', () => {
  test.each([0, 1, 5])(
    'recreates a referenced parent holding %i child row(s) without orphaning them',
    async (childRows) => {
      const db = new Database(':memory:')
      seedFkGraph(db, childRows)

      await runSqliteSchemaTransaction(db, recreateParent)

      expect(db.query('SELECT COUNT(*) AS c FROM invoices').get()).toEqual({ c: childRows })
      expect(db.query('SELECT COUNT(*) AS c FROM customers').get()).toEqual({ c: 1 })
      expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
      db.close()
    }
  )

  test('restores runtime foreign-key enforcement after the transaction', async () => {
    const db = new Database(':memory:')
    seedFkGraph(db, 2)

    await runSqliteSchemaTransaction(db, recreateParent)

    // The suspension is scoped to the migration: an orphan insert is rejected
    // again afterwards. Without the `finally` restore this would silently pass.
    expect(() =>
      db.exec(`INSERT INTO invoices (reference, customer) VALUES ('ORPHAN', 424242)`)
    ).toThrow(/FOREIGN KEY constraint failed/i)
    expect(db.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    db.close()
  })

  test('rejects a migration that genuinely leaves a dangling reference, naming the tables', async () => {
    const db = new Database(':memory:')
    seedFkGraph(db, 3)

    // Dropping the parent outright — no replacement — is the case suspension
    // must NOT wave through. `foreign_key_check` is what preserves that.
    const failure = await runSqliteSchemaTransaction(db, async (tx) => {
      await tx.unsafe('DROP TABLE customers')
    }).then(
      () => undefined,
      (error: Error) => error
    )

    expect(failure?.message).toMatch(/FOREIGN KEY constraint failed/i)
    // Names the child, the parent it lost, and how many rows — a migration
    // failure an operator can actually act on.
    expect(failure?.message).toMatch(/'invoices' -> 'customers' \(3 rows\)/)

    // AND: rolled back — the parent is still there and the children intact.
    expect(db.query('SELECT COUNT(*) AS c FROM customers').get()).toEqual({ c: 1 })
    expect(db.query('SELECT COUNT(*) AS c FROM invoices').get()).toEqual({ c: 3 })
    db.close()
  })

  test('rolls back and restores enforcement when the DDL itself throws', async () => {
    const db = new Database(':memory:')
    seedFkGraph(db, 1)

    await expect(
      runSqliteSchemaTransaction(db, async (tx) => {
        await tx.unsafe('CREATE TABLE scratch (id INTEGER)')
        await tx.unsafe('THIS IS NOT SQL')
      })
    ).rejects.toThrow()

    expect(
      db.query(`SELECT COUNT(*) AS c FROM sqlite_master WHERE name = 'scratch'`).get()
    ).toEqual({ c: 0 })
    expect(db.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    db.close()
  })
})

describe('bound values through a TransactionLike', () => {
  test('the SQLite adapter binds $1, $2 positionally, so a quote is data, not syntax', async () => {
    const db = new Database(':memory:')
    const tx = sqliteTransactionLike(db)
    await tx.unsafe('CREATE TABLE notes (title TEXT, body TEXT)')
    await tx.unsafe('INSERT INTO notes (title, body) VALUES ($1, $2)', [
      "it's",
      "x'); DROP TABLE notes; --",
    ])
    expect(await tx.unsafe('SELECT title, body FROM notes WHERE title = $1', ["it's"])).toEqual([
      { title: "it's", body: "x'); DROP TABLE notes; --" },
    ])
    db.close()
  })

  test('the PostgreSQL wrapper forwards the values instead of dropping them', async () => {
    const calls: unknown[] = []
    const tx = postgresTransactionLike({
      unsafe: (sql, values) => {
        calls.push([sql, values])
        return Promise.resolve([])
      },
    })
    await tx.unsafe('SELECT $1', ['a'])
    await tx.unsafe('SELECT 1')
    expect(calls).toEqual([
      ['SELECT $1', ['a']],
      ['SELECT 1', undefined],
    ])
  })
})

describe('sqliteTransactionLike.unsafe and execEngineScript, on a SQLite file', () => {
  let directory = ''
  let db: Database
  const tables = (): readonly string[] =>
    (
      db.query(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all() as {
        readonly name: string
      }[]
    ).map((row) => row.name)

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'sovrium-dialect-ddl-'))
    db = new Database(join(directory, 'app.db'), { create: true })
  })
  afterAll(async () => {
    db.close()
    await rm(directory, { recursive: true, force: true })
  })

  test('unsafe refuses a text holding two statements and runs neither', async () => {
    const tx = sqliteTransactionLike(db)
    await expect(tx.unsafe('CREATE TABLE a (n int); CREATE TABLE b (n int)')).rejects.toThrow(
      'one call runs one statement'
    )
    expect(tables()).not.toContain('a')
    expect(tables()).not.toContain('b')
  })

  test('unsafe runs one statement, and binds its values', async () => {
    const tx = sqliteTransactionLike(db)
    await tx.unsafe('CREATE TABLE c (n int)')
    await tx.unsafe('INSERT INTO c (n) VALUES ($1)', [7])
    expect(await tx.unsafe('SELECT n FROM c WHERE n = $1', [7])).toEqual([{ n: 7 }])
  })

  test('the engine entry point runs a script of two statements whole', async () => {
    await execEngineScript(
      sqliteTransactionLike(db),
      'CREATE TABLE d (n int); CREATE TABLE e (n int)'
    )
    expect(tables()).toEqual(expect.arrayContaining(['d', 'e']))
  })
})
