/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { is } from 'drizzle-orm'
import { getTableConfig as getPgTableConfig, PgTable } from 'drizzle-orm/pg-core'
import { getTableConfig as getSqliteTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { RESET_CLEAR_STAGES, type ClearStage } from './seed-reset-clear'
import { RESET_TABLE_FATES } from './seed-reset-coverage'
import { ENGINE_TABLE_MAP } from './sqlite-to-postgres-table-map'

/**
 * The mechanical guard behind {@link RESET_TABLE_FATES}: every engine table of
 * the LIVE Drizzle schema — walked from both trees, not read from a copy — has
 * a fate under a reset, and every table a reset clears is cleared by the
 * stage its fate names. A new system table fails here until someone decides
 * whether a reset clears it.
 */

const SCHEMA_DIR = join(import.meta.dir, 'drizzle/schema')
const SQLITE_SCHEMA_DIR = join(import.meta.dir, 'drizzle/schema-sqlite')
const AUTH_SCHEMA_DIR = join(import.meta.dir, '../auth/better-auth')

const moduleFiles = (dir: string, prefix = ''): readonly string[] =>
  readdirSync(dir)
    .filter((file) => file.startsWith(prefix) && file.endsWith('.ts') && !file.includes('.test.'))
    .map((file) => join(dir, file))

const exportsOf = async (paths: readonly string[]): Promise<readonly unknown[]> =>
  (await Promise.all(paths.map(async (path) => Object.values(await import(path))))).flat()

/** Every PostgreSQL engine table, as `schema.name`. */
const postgresTables = async (): Promise<ReadonlySet<string>> =>
  new Set(
    (
      await exportsOf([...moduleFiles(SCHEMA_DIR), ...moduleFiles(AUTH_SCHEMA_DIR, 'schema')])
    ).flatMap((value) => {
      if (!is(value, PgTable)) return []
      const config = getPgTableConfig(value)
      return [`${config.schema ?? 'public'}.${config.name}`]
    })
  )

/**
 * A SQLite engine table's PostgreSQL name by the prefix rule both trees follow
 * (`auth_x` is `auth.x`, `system_x` is `system.x`), for the tables a database
 * copy skips and so `ENGINE_TABLE_MAP` does not name.
 */
const qualifiedBySqlitePrefix = (name: string): string => {
  const [, namespace, table] = /^(auth|system)_(.+)$/.exec(name) ?? []
  return namespace === undefined || table === undefined ? `public.${name}` : `${namespace}.${table}`
}

/** Every SQLite engine table, by its PostgreSQL partner's `schema.name`. */
const sqliteTables = async (): Promise<ReadonlySet<string>> =>
  new Set(
    (await exportsOf(moduleFiles(SQLITE_SCHEMA_DIR))).flatMap((value) => {
      if (!is(value, SQLiteTable)) return []
      const name = getSqliteTableConfig(value).name
      return [ENGINE_TABLE_MAP[name] ?? qualifiedBySqlitePrefix(name)]
    })
  )

/** Every table a clear stage deletes from, as `schema.name`, with its stage. */
const stagedTables = (): readonly (readonly [table: string, stage: string])[] =>
  Object.entries(RESET_CLEAR_STAGES).flatMap(
    ([stage, { namespace, clears }]: [string, ClearStage]) =>
      clears.map(([table]) => [`${namespace}.${table}`, stage] as const)
  )

const sorted = (values: Iterable<string>): readonly string[] => [...values].toSorted()

describe('seed reset coverage', () => {
  test('every PostgreSQL engine table has a fate under a reset, and every fate names a table', async () => {
    expect(sorted(Object.keys(RESET_TABLE_FATES))).toEqual(sorted(await postgresTables()))
  })

  test('every SQLite engine table has a fate under a reset, and every fate names a table', async () => {
    expect(sorted(Object.keys(RESET_TABLE_FATES))).toEqual(sorted(await sqliteTables()))
  })

  test('a cleared table is cleared by exactly the stage its fate names', () => {
    const staged = stagedTables()
    const declared = Object.entries(RESET_TABLE_FATES).flatMap(([table, fate]) =>
      fate.fate === 'cleared' ? [[table, fate.stage] as const] : []
    )
    expect(sorted(staged.map(([table, stage]) => `${table} <- ${stage}`))).toEqual(
      sorted(declared.map(([table, stage]) => `${table} <- ${stage}`))
    )
  })

  test('no table is cleared by two stages', () => {
    const tables = stagedTables().map(([table]) => table)
    expect(tables.filter((table, index) => tables.indexOf(table) !== index)).toEqual([])
  })

  test('every table a reset leaves alone says why', () => {
    const silent = Object.entries(RESET_TABLE_FATES).filter(([, fate]) =>
      fate.fate === 'kept' || fate.fate === 'unreviewed'
        ? fate.reason.trim() === ''
        : fate.fate === 'rebuilt' && fate.how.trim() === ''
    )
    expect(silent).toEqual([])
  })
})
