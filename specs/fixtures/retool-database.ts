/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Pool } from 'pg'
import { IMPORT_SOURCES_DIR } from '../../scripts/drift/check-import-source-contract-drift'

/**
 * A Retool Database stand-in for `sovrium import fetch retool-db:…`, so no E2E
 * test ever reaches a real Retool organisation.
 *
 * A Retool Database IS a managed PostgreSQL reached by a connection URL, so the
 * stand-in is a real PostgreSQL database: a scratch database created on the
 * test container (`TEST_DATABASE_CONTAINER_URL`, the one global setup starts),
 * never the app's own database. It is loaded from the PINNED contract under
 * `scripts/baselines/import-sources/retool-database/<version>/`:
 *
 *   1. `samples/pg-dump-schema-only.synthetic.sql`, run as is (the dump sets an
 *      empty `search_path`, so every name in it is schema-qualified);
 *   2. `samples/rows.synthetic.json`, inserted table by table in the file's order
 *      (parents first), with bound parameters;
 *   3. every serial sequence reset to its column's maximum, as a restore does.
 *
 * Opt-in per spec: nothing is created until a spec calls
 * {@link startRetoolDatabaseFixture}. While the fixture is open,
 * `process.env.SOVRIUM_IMPORT_RETOOL_DB_URL` holds its URL; `close()` restores
 * the previous value and drops the database.
 *
 * @example
 * ```typescript
 * const retool = await startRetoolDatabaseFixture()
 * try {
 *   const result = await fetchSource(['retool-db:$env.RETOOL_DB_URL', '--out', out], {
 *     cwd: dir,
 *     env: { RETOOL_DB_URL: retool.url },
 *   })
 * } finally {
 *   await retool.close()
 * }
 * ```
 */

/** The variable a spec reads the fixture URL from (`CLI-IMPORT-FETCH-012`). */
export const RETOOL_DB_URL_ENV = 'SOVRIUM_IMPORT_RETOOL_DB_URL'

/** The pinned contract folder the fixture loads. */
export const RETOOL_DB_CONTRACT = 'retool-database/2026-10-19'

export interface RetoolDatabaseFixture {
  /** `postgresql://…/<scratch database>` on the test container. */
  readonly url: string
  /** The scratch database's name. */
  readonly database: string
  /** Rows inserted per schema-qualified table. */
  readonly rows: Readonly<Record<string, number>>
  /** `{ SOVRIUM_IMPORT_RETOOL_DB_URL: url }`, to spread into a spawned env. */
  readonly env: Readonly<Record<string, string>>
  /** Restore the env var and drop the database. */
  readonly close: () => Promise<void>
}

type Row = Readonly<Record<string, unknown>>

const QUALIFIED = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/

/** `"schema"."table"` for a pinned `schema.table` key, refusing anything else. */
const quoteTable = (qualified: string): string => {
  if (!QUALIFIED.test(qualified)) throw new Error(`retool-database: bad table key ${qualified}`)
  return qualified
    .split('.')
    .map((part) => `"${part}"`)
    .join('.')
}

const quoteColumn = (column: string): string => {
  if (!/^[a-z_][a-z0-9_]*$/.test(column)) throw new Error(`retool-database: bad column ${column}`)
  return `"${column}"`
}

/** One INSERT per row: identifiers from the pinned file (checked), values bound. */
export const insertStatements = (
  rows: Readonly<Record<string, readonly Row[]>>
): readonly { readonly text: string; readonly values: readonly unknown[] }[] =>
  Object.entries(rows).flatMap(([table, list]) =>
    list.map((row) => {
      const columns = Object.keys(row)
      // A jsonb value is sent as JSON text; node-postgres would turn a JS array into a PG array.
      const values = columns.map((column) => {
        const value = row[column]
        return value !== null && typeof value === 'object' && !Array.isArray(value)
          ? JSON.stringify(value)
          : value
      })
      return {
        text:
          `INSERT INTO ${quoteTable(table)} (${columns.map(quoteColumn).join(', ')}) ` +
          `VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})`,
        values,
      }
    })
  )

/** Reset every sequence a column owns to that column's maximum. */
const RESET_SEQUENCES = `
DO $$
DECLARE s record;
BEGIN
  FOR s IN
    SELECT seq.relname AS seq, ns.nspname AS schema, tab.relname AS tab, att.attname AS col
    FROM pg_class seq
    JOIN pg_depend dep ON dep.objid = seq.oid AND dep.deptype = 'a'
    JOIN pg_class tab ON tab.oid = dep.refobjid
    JOIN pg_namespace ns ON ns.oid = seq.relnamespace
    JOIN pg_attribute att ON att.attrelid = tab.oid AND att.attnum = dep.refobjsubid
    WHERE seq.relkind = 'S'
  LOOP
    EXECUTE format(
      'SELECT setval(%L, COALESCE((SELECT max(%I) FROM %I.%I), 1), (SELECT max(%I) FROM %I.%I) IS NOT NULL)',
      s.schema || '.' || s.seq, s.col, s.schema, s.tab, s.col, s.schema, s.tab
    );
  END LOOP;
END $$;`

const withDatabase = (containerUrl: string, database: string): string => {
  const url = new URL(containerUrl)
  url.pathname = `/${database}`
  return url.toString()
}

export const startRetoolDatabaseFixture = async (
  options: { readonly root?: string } = {}
): Promise<RetoolDatabaseFixture> => {
  const containerUrl = process.env['TEST_DATABASE_CONTAINER_URL']
  if (containerUrl === undefined || containerUrl === '') {
    throw new Error(
      'retool-database: TEST_DATABASE_CONTAINER_URL is unset; the PostgreSQL container starts in global setup'
    )
  }
  const root = options.root ?? resolve(import.meta.dir, '..', '..')
  const folder = join(root, IMPORT_SOURCES_DIR, RETOOL_DB_CONTRACT, 'samples')
  const schema = await readFile(join(folder, 'pg-dump-schema-only.synthetic.sql'), 'utf8')
  const rows = JSON.parse(await readFile(join(folder, 'rows.synthetic.json'), 'utf8')) as Record<
    string,
    readonly Row[]
  >

  const database = `retool_fixture_${randomUUID().replaceAll('-', '').slice(0, 16)}`
  const admin = new Pool({ connectionString: containerUrl, max: 1 })
  await admin.query(`CREATE DATABASE "${database}"`)
  const url = withDatabase(containerUrl, database)
  const pool = new Pool({ connectionString: url, max: 1 })
  const client = await pool.connect()
  try {
    // A simple-protocol query runs the whole dump, every statement in order.
    await client.query(schema)
    await client.query('BEGIN')
    for (const statement of insertStatements(rows)) {
      await client.query(statement.text, [...statement.values])
    }
    await client.query(RESET_SEQUENCES)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
    await pool.end()
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
    await admin.end()
    throw error
  }
  client.release()
  await pool.end()

  const previous = process.env[RETOOL_DB_URL_ENV]
  process.env[RETOOL_DB_URL_ENV] = url
  return {
    url,
    database,
    rows: Object.fromEntries(Object.entries(rows).map(([table, list]) => [table, list.length])),
    env: { [RETOOL_DB_URL_ENV]: url },
    close: async () => {
      if (previous === undefined) delete process.env[RETOOL_DB_URL_ENV]
      else process.env[RETOOL_DB_URL_ENV] = previous
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`)
      await admin.end()
    },
  }
}
