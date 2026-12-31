/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test, expect } from 'bun:test'
import { getTableColumns } from 'drizzle-orm'
import { getTableConfig as getPgTableConfig } from 'drizzle-orm/pg-core'
import { getTableConfig as getSqliteTableConfig } from 'drizzle-orm/sqlite-core'
import { ENGINE_TABLE_MAP } from '../sqlite-to-postgres-table-map'

/**
 * The column-level guard behind `resolveDialectSchema` (`dialect-schema.ts`).
 *
 * The engine's system and auth tables are declared twice, by hand: once in
 * pg-core (`schema/` and the Better Auth `schema*.ts` files) and once in
 * sqlite-core (`schema-sqlite/`). Repositories pick one at runtime and type it
 * as the PostgreSQL table, which is sound only while both declare the same
 * column property names. `sqlite-to-postgres-table-map.test.ts` proves every
 * table has a partner; this proves each partner has the same columns, the same
 * NOT NULL flags and the same primary key, so a column added to one tree only
 * fails here instead of as `no such column` on the other dialect.
 */

/**
 * Columns PostgreSQL declares and SQLite deliberately does not, keyed
 * `<sqlite table>.<column key>`, each with its reason. They are excluded from
 * the column and NOT NULL comparisons, and a test fails when an entry stops
 * being true, so the list cannot outlive the divergence it excuses.
 */
const KNOWN_DIVERGENCES: Readonly<Record<string, string>> = {
  'system_search_index.contentTsv':
    'PostgreSQL full-text column (tsvector + GIN); SQLite searches through FTS5 virtual tables instead',
  'system__admin_search_index.contentTsv':
    'PostgreSQL generated tsvector over title and body; SQLite searches through an FTS5 mirror instead',
}

interface TableShape {
  readonly columns: ReadonlySet<string>
  readonly notNull: ReadonlySet<string>
  readonly primaryKey: ReadonlySet<string>
}

const moduleFiles = (dir: string, prefix = ''): readonly string[] =>
  readdirSync(dir)
    .filter((file) => file.startsWith(prefix) && file.endsWith('.ts') && !file.includes('.test.'))
    .map((file) => join(dir, file))

const importAll = async (paths: readonly string[]): Promise<readonly unknown[]> => {
  const modules = await Promise.all(
    paths.map(async (path) => (await import(path)) as Record<string, unknown>)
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

interface ConfigLike {
  readonly name: string
  readonly schema?: string
  readonly primaryKeys: readonly { readonly columns: readonly { readonly name: string }[] }[]
}

/** A table's column JS keys, NOT NULL keys and primary-key keys. */
const shapeOf = (table: unknown, config: ConfigLike): TableShape => {
  const entries = Object.entries(
    getTableColumns(table as Parameters<typeof getTableColumns>[0]) as Record<
      string,
      { readonly name: string; readonly notNull: boolean; readonly primary: boolean }
    >
  )
  const keyBySqlName = new Map(entries.map(([key, column]) => [column.name, key]))
  const compositeKeys = config.primaryKeys.flatMap((pk) =>
    pk.columns.map((column) => keyBySqlName.get(column.name) ?? `?${column.name}`)
  )
  return {
    columns: new Set(entries.map(([key]) => key)),
    notNull: new Set(entries.filter(([, column]) => column.notNull).map(([key]) => key)),
    primaryKey: new Set([
      ...entries.filter(([, column]) => column.primary).map(([key]) => key),
      ...compositeKeys,
    ]),
  }
}

/** Every SQLite table, by physical name. */
async function sqliteShapes(): Promise<ReadonlyMap<string, TableShape>> {
  const exported = await importAll(moduleFiles(join(import.meta.dir, 'schema-sqlite')))
  return new Map(
    exported.flatMap((value) => {
      const config = tryConfig(() =>
        getSqliteTableConfig(value as Parameters<typeof getSqliteTableConfig>[0])
      )
      return config?.name === undefined
        ? []
        : [[config.name, shapeOf(value, config as unknown as ConfigLike)] as const]
    })
  )
}

/** Every PostgreSQL table, as `schema.name` — the engine tree plus the Better Auth tables. */
async function postgresShapes(): Promise<ReadonlyMap<string, TableShape>> {
  const exported = await importAll([
    ...moduleFiles(join(import.meta.dir, 'schema')),
    ...moduleFiles(join(import.meta.dir, '../../auth/better-auth'), 'schema'),
  ])
  return new Map(
    exported.flatMap((value) => {
      const config = tryConfig(() =>
        getPgTableConfig(value as Parameters<typeof getPgTableConfig>[0])
      )
      return config?.name === undefined
        ? []
        : [
            [
              `${config.schema ?? 'public'}.${config.name}`,
              shapeOf(value, config as unknown as ConfigLike),
            ] as const,
          ]
    })
  )
}

const sorted = (set: ReadonlySet<string>): readonly string[] => [...set].toSorted()

/** One line per pair whose `pick`ed key set differs, naming the keys on one side only. */
const divergences = (
  pairs: readonly (readonly [string, TableShape, TableShape])[],
  pick: (shape: TableShape) => ReadonlySet<string>
): readonly string[] =>
  pairs.flatMap(([source, sqlite, postgres]) => {
    const sqliteOnly = sorted(pick(sqlite)).filter((key) => !pick(postgres).has(key))
    const postgresOnly = sorted(pick(postgres)).filter((key) => !pick(sqlite).has(key))
    return sqliteOnly.length === 0 && postgresOnly.length === 0
      ? []
      : [`${source}: sqlite-only [${sqliteOnly.join(', ')}], pg-only [${postgresOnly.join(', ')}]`]
  })

type TablePair = readonly [string, TableShape, TableShape]

async function rawTablePairs(): Promise<readonly TablePair[]> {
  const [sqlite, postgres] = await Promise.all([sqliteShapes(), postgresShapes()])
  return Object.entries(ENGINE_TABLE_MAP).flatMap(([source, target]) => {
    const sqliteShape = sqlite.get(source)
    const postgresShape = postgres.get(target)
    return sqliteShape === undefined || postgresShape === undefined
      ? []
      : [[source, sqliteShape, postgresShape] as const]
  })
}

const withoutKnown = (source: string, keys: ReadonlySet<string>): ReadonlySet<string> =>
  new Set([...keys].filter((key) => KNOWN_DIVERGENCES[`${source}.${key}`] === undefined))

/** The pairs with each {@link KNOWN_DIVERGENCES} column removed from the PostgreSQL side. */
async function tablePairs(): Promise<readonly TablePair[]> {
  return (await rawTablePairs()).map(([source, sqlite, postgres]) => [
    source,
    sqlite,
    {
      columns: withoutKnown(source, postgres.columns),
      notNull: withoutKnown(source, postgres.notNull),
      primaryKey: postgres.primaryKey,
    },
  ])
}

describe('SQLite ↔ PostgreSQL Drizzle schema column parity', () => {
  test('every mapped table pair resolves on both sides, auth tables included', async () => {
    const pairs = await tablePairs()
    // Positive control: a walk that matched nothing would pass every parity test vacuously.
    expect(pairs.length).toBe(Object.keys(ENGINE_TABLE_MAP).length)
    expect(pairs.map(([source]) => source)).toContain('auth_user')
    expect(pairs.map(([source]) => source)).toContain('auth_session')
  })

  test('every known divergence is still a PostgreSQL-only column', async () => {
    const pairs = new Map((await rawTablePairs()).map(([source, ...shapes]) => [source, shapes]))
    const stale = Object.keys(KNOWN_DIVERGENCES).filter((entry) => {
      const [source = '', key = ''] = entry.split('.')
      const shapes = pairs.get(source)
      return shapes === undefined || shapes[0].columns.has(key) || !shapes[1].columns.has(key)
    })
    expect(stale).toEqual([])
  })

  test('each pair declares the same column property names', async () => {
    expect(divergences(await tablePairs(), (shape) => shape.columns)).toEqual([])
  })

  test('each pair agrees on which columns are NOT NULL', async () => {
    expect(divergences(await tablePairs(), (shape) => shape.notNull)).toEqual([])
  })

  test('each pair declares the same primary key', async () => {
    expect(divergences(await tablePairs(), (shape) => shape.primaryKey)).toEqual([])
  })
})
