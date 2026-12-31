/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { getTableConfig as postgresTable } from 'drizzle-orm/pg-core'
import { getTableConfig as sqliteTable } from 'drizzle-orm/sqlite-core'
import { OWNED_ENGINE_TABLES, RECORD_ENGINE_TABLES } from './organization-erasure-coverage'

/**
 * Holds the erasure of an organisation against the live schema of both
 * databases, and against the census saying whose each engine table is. A table
 * that gains an `organization_id`, a census row that says a table is an
 * organisation's own or a record's, and a table kept through another one that
 * no longer goes with it, each fail here until the erasure knows them.
 *
 * A table created outside these schemas, by a statement of its own, is not
 * scanned. The census reads that statement and fails until the table has a row,
 * and a row calling it an organisation's own fails here until it is listed. A
 * name built at run time is read by neither: its census row is a review.
 */

interface ScannedTable {
  /** `system.notifications`, whichever database declares it. */
  readonly name: string
  readonly columns: readonly string[]
  /** The tables whose rows take this one's rows with them. */
  readonly goesWith: readonly string[]
}

type Config = ReturnType<typeof postgresTable> | ReturnType<typeof sqliteTable>

/** SQLite has no namespaces: a system table is `system_x`, an auth one its bare name. */
const qualified = ({ name, schema }: { readonly name: string; readonly schema?: string }) => {
  if (schema !== undefined) return `${schema}.${name}`
  if (name.startsWith('system_')) return `system.${name.slice('system_'.length)}`
  return name.startsWith('auth_') ? `auth.${name.slice('auth_'.length)}` : `auth.${name}`
}

const configOf = (exported: unknown, read: (table: never) => Config): Config | undefined => {
  try {
    return read(exported as never)
  } catch {
    return undefined
  }
}

const scan = async (
  dirs: readonly string[],
  read: (table: never) => Config
): Promise<readonly ScannedTable[]> => {
  const paths = dirs.flatMap((dir) =>
    readdirSync(join(import.meta.dir, dir))
      .filter((file) => file.endsWith('.ts') && !file.includes('.test.'))
      .map((file) => join(import.meta.dir, dir, file))
  )
  // A module that does not import fails the run: its tables would go unread, and unread is no answer.
  const modules = await Promise.all(
    paths.map(async (path) => (await import(path)) as Record<string, unknown>)
  )
  return modules.flatMap((module) =>
    Object.values(module).flatMap((exported) => {
      const config = configOf(exported, read)
      if (config === undefined) return []
      return [
        {
          name: qualified(config as { name: string; schema?: string }),
          columns: config.columns.map((column) => column.name),
          goesWith: config.foreignKeys.flatMap((key) =>
            key.onDelete === 'cascade'
              ? [qualified(read(key.reference().foreignTable as never) as { name: string })]
              : []
          ),
        },
      ]
    })
  )
}

const postgres = await scan(['../drizzle/schema', '../../auth/better-auth'], postgresTable as never)
const sqlite = await scan(['../drizzle/schema-sqlite'], sqliteTable as never)

interface CensusRow {
  readonly verdict: string
  readonly column?: string
}

const census = Object.entries(
  (
    JSON.parse(
      readFileSync(
        join(import.meta.dir, '../../../../scripts/baselines/organization-engine-tables.json'),
        'utf8'
      )
    ) as { readonly tables: Readonly<Record<string, CensusRow>> }
  ).tables
)

const owned = new Map(OWNED_ENGINE_TABLES.map((row) => [`${row.namespace}.${row.table}`, row]))
const filed = new Set(RECORD_ENGINE_TABLES.map(({ table }) => `system.${table}`))

describe('the erasure of an organisation reaches every engine table', () => {
  test('the scan reads both databases', () => {
    expect(postgres.length).toBeGreaterThan(60)
    expect(sqlite.length).toBeGreaterThan(60)
  })

  for (const [engine, tables] of Object.entries({ postgres, sqlite })) {
    test(`${engine}: a table naming an organisation is one the erasure empties`, () => {
      const forgotten = tables
        .filter(({ columns }) => columns.includes('organization_id'))
        .map(({ name }) => name)
        .filter((name) => !owned.has(name))
      expect([...new Set(forgotten)]).toEqual([])
    })

    test(`${engine}: every listed column exists`, () => {
      const missing = OWNED_ENGINE_TABLES.filter(({ namespace }) => namespace !== 'public').filter(
        ({ namespace, table, column }) =>
          !tables.some(
            ({ name, columns }) => name === `${namespace}.${table}` && columns.includes(column)
          )
      )
      expect(missing).toEqual([])
      const unfiled = RECORD_ENGINE_TABLES.filter(({ optional }) => optional !== true).filter(
        ({ table, tableColumn, recordColumn }) =>
          !tables.some(
            ({ name, columns }) =>
              name === `system.${table}` &&
              columns.includes(tableColumn) &&
              columns.includes(recordColumn)
          )
      )
      expect(unfiled).toEqual([])
    })

    test(`${engine}: a table held through another goes with it`, () => {
      const goes = (name: string, seen: readonly string[] = []): boolean =>
        tables
          .filter((table) => table.name === name)
          .some(({ goesWith }) =>
            goesWith.some(
              (parent) =>
                owned.has(parent) || (!seen.includes(parent) && goes(parent, [...seen, name]))
            )
          )
      const left = census
        .filter(([, { verdict }]) => verdict === 'through')
        .map(([name]) => name)
        // Deleted request by request, in the order their guard asks for.
        .filter((name) => !name.startsWith('system.signature_'))
        .filter((name) => !goes(name))
      expect(left).toEqual([])
    })
  }

  test("a table the census calls an organisation's own is listed, by the column it names", () => {
    const wrong = census
      .filter(([, { verdict }]) => verdict === 'own')
      .filter(([name, { column }]) => owned.get(name)?.column !== column)
      .map(([name]) => name)
    expect(wrong).toEqual([])
  })

  test('a table the census files under a record is deleted with the record', () => {
    const wrong = census
      .filter(([name, { verdict }]) => verdict === 'record' && !filed.has(name))
      .map(([name]) => name)
    expect(wrong).toEqual([])
  })

  // The two ledgers of the stores: a generic delete of their rows would forget
  // bytes a store still keeps, and the erasure would be said done with the file
  // still there. The erasure releases the holds gone stale, carries out what is
  // owed and is not done while a delete, a live hold or a file still being sent is
  // left   // (`retryOwedFilesOf` and `filesLeftOf`, `organization-erasure.ts`).
  const OWED = ['system.owed_object_deletes', 'system.replace_holds']

  test('what a store still owes is waited for, and never deleted as rows', () => {
    const owing = OWNED_ENGINE_TABLES.filter(({ step }) => step === 'owed')
    expect(owing.map(({ namespace, table }) => `${namespace}.${table}`)).toEqual(OWED)
    const tables = new Set(owing.map(({ table }) => table))
    const deleted = OWNED_ENGINE_TABLES.filter(
      ({ table, step }) => step !== 'owed' && tables.has(table)
    )
    expect(deleted).toEqual([])
    expect(RECORD_ENGINE_TABLES.filter(({ table }) => tables.has(table))).toEqual([])
  })

  test('a table the census keeps for the instance or a person is not listed', () => {
    const wrong = census
      .filter(([, { verdict }]) => verdict === 'instance' || verdict === 'person')
      .map(([name]) => name)
      .filter((name) => owned.has(name) || filed.has(name))
    expect(wrong).toEqual([])
  })
})
