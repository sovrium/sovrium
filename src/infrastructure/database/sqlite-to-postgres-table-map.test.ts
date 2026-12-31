/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { describe, test, expect } from 'bun:test'
import { getTableConfig as getPgTableConfig } from 'drizzle-orm/pg-core'
import { getTableConfig as getSqliteTableConfig } from 'drizzle-orm/sqlite-core'
import {
  COPIED_ROW_FILTERS,
  ENGINE_TABLE_MAP,
  POSTGRES_ONLY_TABLES,
  SKIPPED_SQLITE_TABLES,
  isSqliteSearchStructure,
  planTableCopies,
} from './sqlite-to-postgres-table-map'

/**
 * The mechanical guard behind {@link ENGINE_TABLE_MAP}: a SQLite → PostgreSQL
 * restore copies only the tables the map names, so a system table added to the
 * schema without an entry would be dropped out of every such restore without a
 * sound. This walks the LIVE Drizzle schemas of both dialects and asserts every
 * table on either side carries a verdict, and that no verdict names a table the
 * schemas no longer have.
 */

const moduleFiles = (dir: string, prefix = ''): readonly string[] =>
  readdirSync(dir)
    .filter((file) => file.startsWith(prefix) && file.endsWith('.ts') && !file.includes('.test.'))
    .map((file) => join(dir, file))

const importAll = async (paths: readonly string[]): Promise<readonly unknown[]> => {
  const modules = await Promise.all(
    paths.map(async (path) => {
      try {
        return (await import(path)) as Record<string, unknown>
      } catch {
        return {}
      }
    })
  )
  return modules.flatMap((mod) => Object.values(mod))
}

const tryConfig = <A>(read: () => A): A | undefined => {
  try {
    return read()
  } catch {
    return undefined
  }
}

/** Every SQLite table the Drizzle schema declares, by its physical name. */
async function sqliteTables(): Promise<ReadonlySet<string>> {
  const exported = await importAll(moduleFiles(join(import.meta.dir, 'drizzle/schema-sqlite')))
  return new Set(
    exported.flatMap((value) => {
      const config = tryConfig(() =>
        getSqliteTableConfig(value as Parameters<typeof getSqliteTableConfig>[0])
      )
      return config?.name === undefined ? [] : [config.name]
    })
  )
}

/** Every PostgreSQL table the Drizzle schema declares, as `schema.name`. */
async function postgresTables(): Promise<ReadonlySet<string>> {
  const exported = await importAll([
    ...moduleFiles(join(import.meta.dir, 'drizzle/schema')),
    ...moduleFiles(join(import.meta.dir, '../auth/better-auth'), 'schema'),
  ])
  return new Set(
    exported.flatMap((value) => {
      const config = tryConfig(() =>
        getPgTableConfig(value as Parameters<typeof getPgTableConfig>[0])
      )
      return config?.name === undefined ? [] : [`${config.schema ?? 'public'}.${config.name}`]
    })
  )
}

describe('SQLite → PostgreSQL table map coverage', () => {
  test('every SQLite engine table is mapped or skipped with a reason', async () => {
    const tables = await sqliteTables()
    // Positive control: a walk that found nothing would pass vacuously.
    expect(tables.size).toBeGreaterThan(60)
    const unclassified = [...tables].filter(
      (table) =>
        ENGINE_TABLE_MAP[table] === undefined &&
        SKIPPED_SQLITE_TABLES[table] === undefined &&
        !isSqliteSearchStructure(table)
    )
    expect(unclassified).toEqual([])
  })

  test('every PostgreSQL engine table is fed by a SQLite table, or named as fed by none', async () => {
    const tables = await postgresTables()
    expect(tables.size).toBeGreaterThan(60)
    const fed = new Set(Object.values(ENGINE_TABLE_MAP))
    const skippedTargets = new Set(
      Object.keys(SKIPPED_SQLITE_TABLES).flatMap((table) => {
        const qualified = table.startsWith('system_')
          ? `system.${table.slice('system_'.length)}`
          : undefined
        return qualified === undefined ? [] : [qualified]
      })
    )
    const unclassified = [...tables].filter(
      (table) =>
        !fed.has(table) && !skippedTargets.has(table) && POSTGRES_ONLY_TABLES[table] === undefined
    )
    expect(unclassified).toEqual([])
  })

  test('no mapping names a table either schema no longer has', async () => {
    const [sqlite, postgres] = await Promise.all([sqliteTables(), postgresTables()])
    const stale = Object.entries(ENGINE_TABLE_MAP).filter(
      ([source, target]) => !sqlite.has(source) || !postgres.has(target)
    )
    expect(stale).toEqual([])
  })
})

describe('planTableCopies', () => {
  const targets = new Set(['auth.user', 'public.audit_log', 'public.orders', 'public.orders_base'])

  test('engine tables follow the map, config tables keep their name in public', () => {
    expect(
      planTableCopies(['auth_user', 'audit_log', 'orders', 'orders_base'], targets).copies
    ).toEqual([
      { source: 'auth_user', schema: 'auth', table: 'user' },
      { source: 'audit_log', schema: 'public', table: 'audit_log' },
      { source: 'orders', schema: 'public', table: 'orders' },
      { source: 'orders_base', schema: 'public', table: 'orders_base' },
    ])
  })

  test('a backup still holding the audit trail under its old name sends it to the trail', () => {
    const withTrail = new Set([...targets, 'system.audit_log'])
    expect(
      planTableCopies(['audit_log', 'orders'], withTrail, { audit_log: 'system.audit_log' }).copies
    ).toEqual([
      { source: 'audit_log', schema: 'system', table: 'audit_log' },
      { source: 'orders', schema: 'public', table: 'orders' },
    ])
    // The trail is `system_audit_log`; `audit_log` is the app's.
    expect(planTableCopies(['audit_log', 'system_audit_log'], withTrail).copies).toEqual([
      { source: 'audit_log', schema: 'public', table: 'audit_log' },
      { source: 'system_audit_log', schema: 'system', table: 'audit_log' },
    ])
  })

  test('bookkeeping and search structures are never copied', () => {
    const plan = planTableCopies(
      [
        '__drizzle_migrations',
        'sqlite_sequence',
        'system_schema_checksum',
        'fts__orders',
        'fts__orders_data',
        'system__admin_search_fts_idx',
      ],
      targets
    )
    expect(plan).toEqual({ copies: [], unmapped: [] })
  })

  test('a table with nowhere to go is reported, never dropped silently', () => {
    expect(planTableCopies(['invoices'], targets).unmapped).toEqual(['invoices'])
  })
})

describe('the replace holds a restore copies', () => {
  test('are mapped, never skipped: a sent hold is the only record of the bytes at its key', () => {
    expect(SKIPPED_SQLITE_TABLES['system_replace_holds']).toBeUndefined()
    expect(Object.values(SKIPPED_SQLITE_TABLES).join(' ')).not.toContain('replace')
    expect(ENGINE_TABLE_MAP['system_replace_holds']).toBe('system.replace_holds')
    expect(
      planTableCopies(['system_replace_holds'], new Set(['system.replace_holds'])).copies
    ).toEqual([{ source: 'system_replace_holds', schema: 'system', table: 'replace_holds' }])
  })

  test('are the sent ones only', () => {
    const filter = COPIED_ROW_FILTERS['system_replace_holds']
    expect(filter).toBeDefined()
    const sqlite = new Database(':memory:')
    sqlite.run('CREATE TABLE system_replace_holds (token TEXT PRIMARY KEY, sent INTEGER NOT NULL)')
    sqlite.run("INSERT INTO system_replace_holds VALUES ('sent', 1), ('unsent', 0)")
    const kept = sqlite
      .query<{ readonly token: string }, []>(
        `SELECT token FROM system_replace_holds WHERE ${filter ?? 'FALSE'}`
      )
      .all()
    sqlite.close()
    expect(kept.map((row) => row.token)).toEqual(['sent'])
  })
})
