/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every table the ENGINE keeps, on both databases, as the Organization Door
 * Census (`scripts/drift/check-organization-door-census.ts`) reads them.
 *
 * Two sources, because the engine creates tables two ways: the Drizzle schema
 * barrels of PostgreSQL and SQLite, and raw `CREATE TABLE IF NOT EXISTS`
 * statements under `src/infrastructure/` for the tables a config opts into. A
 * raw statement whose name is an interpolation cannot be read here; the file
 * holding it is returned instead, so the census can ask for a reviewed row.
 *
 * A table is keyed as PostgreSQL names it, `schema.table`. SQLite has one
 * namespace, so `system_x` is `system.x` and `auth_x` is `auth.x` there.
 */

import { is } from 'drizzle-orm'
import { PgTable, getTableConfig as getPgTableConfig } from 'drizzle-orm/pg-core'
import { SQLiteTable, getTableConfig as getSqliteTableConfig } from 'drizzle-orm/sqlite-core'

export type EngineDialect = 'postgres' | 'sqlite'

/** One table on one database. */
export interface EngineTable {
  readonly key: string
  readonly dialect: EngineDialect
  readonly columns: readonly string[]
  /** The tables its foreign keys point at, keyed the same way. */
  readonly references: readonly string[]
}

/** One source file, repo-relative. */
export interface DdlSource {
  readonly path: string
  readonly text: string
}

/** `system_x` → `system.x`, `auth_x` → `auth.x`, anything else → `public.<name>`. */
export const keyOfSqliteName = (name: string): string => {
  const match = /^(auth|system)_(.+)$/.exec(name)
  return match === null ? `public.${name}` : `${match[1]}.${match[2]}`
}

const unquoted = (name: string): string => name.replaceAll('"', '')

/** `"system"."x"` → `system.x`; an unqualified name is SQLite's. */
export const keyOfIdentifier = (identifier: string): string => {
  const plain = unquoted(identifier)
  return plain.includes('.') ? plain : keyOfSqliteName(plain)
}

const keyOfPostgresTable = (table: PgTable): string => {
  const config = getPgTableConfig(table)
  return `${config.schema ?? 'public'}.${config.name}`
}

/** The tables both Drizzle barrels declare. */
export const drizzleEngineTables = (
  postgresSchema: Readonly<Record<string, unknown>>,
  sqliteSchema: Readonly<Record<string, unknown>>
): readonly EngineTable[] => {
  const postgres = Object.values(postgresSchema).flatMap((value): readonly EngineTable[] => {
    if (!is(value, PgTable)) return []
    const config = getPgTableConfig(value)
    return [
      {
        key: keyOfPostgresTable(value),
        dialect: 'postgres',
        columns: config.columns.map((column) => column.name),
        references: config.foreignKeys.map((key) =>
          keyOfPostgresTable(key.reference().foreignTable as PgTable)
        ),
      },
    ]
  })
  const sqlite = Object.values(sqliteSchema).flatMap((value): readonly EngineTable[] => {
    if (!is(value, SQLiteTable)) return []
    const config = getSqliteTableConfig(value)
    return [
      {
        key: keyOfSqliteName(config.name),
        dialect: 'sqlite',
        columns: config.columns.map((column) => column.name),
        references: config.foreignKeys.map((key) =>
          keyOfSqliteName(getSqliteTableConfig(key.reference().foreignTable as SQLiteTable).name)
        ),
      },
    ]
  })
  return [...postgres, ...sqlite]
}

/**
 * The table each exported Drizzle object declares, by export name. A name two
 * modules give to different tables throws: an import could not be told apart.
 */
export const engineTableObjects = (
  ...barrels: readonly Readonly<Record<string, unknown>>[]
): ReadonlyMap<string, string> => {
  const objects = new Map<string, string>()
  for (const [name, value] of barrels.flatMap((barrel) => Object.entries(barrel))) {
    const key = is(value, PgTable)
      ? keyOfPostgresTable(value)
      : is(value, SQLiteTable)
        ? keyOfSqliteName(getSqliteTableConfig(value).name)
        : undefined
    if (key === undefined) continue
    if (objects.has(name) && objects.get(name) !== key) {
      throw new Error(`the export ${name} declares both ${objects.get(name)} and ${key}`)
    }
    objects.set(name, key)
  }
  return objects
}

/** A statement opening on a literal name, and its column block up to the closing line. */
const LITERAL_TABLE =
  /CREATE\s+(?:VIRTUAL\s+)?TABLE\s+IF\s+NOT\s+EXISTS\s+((?:"?\w+"?\.)?"?\w+"?)\s*\(\s*\n([\s\S]*?)\n\s*\)/g

/** The same statement opening on an interpolation: its name exists only at run time. */
const RUN_TIME_TABLE = /CREATE\s+(?:VIRTUAL\s+)?TABLE\s+IF\s+NOT\s+EXISTS\s+"?\$\{/

const COLUMN_LINE = /^\s*"?([a-z_]\w*)"?\s+[A-Za-z]/

/** The words that open a table constraint rather than a column. */
const CONSTRAINT = new Set(['constraint', 'primary', 'foreign', 'unique', 'check'])

const columnsOf = (body: string): readonly string[] =>
  body
    .split('\n')
    .map((line) => COLUMN_LINE.exec(line)?.[1])
    .filter((name): name is string => name !== undefined && !CONSTRAINT.has(name.toLowerCase()))

/** The tables raw statements create under a literal name. */
export const rawEngineTables = (sources: readonly DdlSource[]): readonly EngineTable[] =>
  sources.flatMap((source) =>
    [...source.text.matchAll(LITERAL_TABLE)].map((match): EngineTable => {
      const identifier = match[1] ?? ''
      return {
        key: keyOfIdentifier(identifier),
        dialect: identifier.includes('.') ? 'postgres' : 'sqlite',
        columns: columnsOf(match[2] ?? ''),
        references: [],
      }
    })
  )

/** The files creating a table whose name is built at run time, sorted. */
export const runTimeNamedFiles = (sources: readonly DdlSource[]): readonly string[] =>
  sources
    .filter((source) => RUN_TIME_TABLE.test(source.text))
    .map((source) => source.path)
    .toSorted()
