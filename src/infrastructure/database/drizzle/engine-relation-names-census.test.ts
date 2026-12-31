/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census behind the names no app table may take
 * (`src/domain/models/app/tables/engine-relation-names.ts`).
 *
 * The domain cannot read the engine's schema, so the two lists there are
 * constants, and this test is what keeps them true: it enumerates every table,
 * view and index both Drizzle schema barrels declare, plus the relations the
 * engine creates by raw DDL, keeps the names an app table could be stored
 * under, and asserts the lists EQUAL what it finds. An engine table or index
 * added to either schema fails here until the list follows.
 *
 * An app table is created in PostgreSQL's `public` schema, and on SQLite in
 * the one namespace every table and index shares, letter case ignored. Every
 * engine relation name an app table could take there is on exactly ONE list:
 *
 * - REFUSED now: held on both engines by the Drizzle schemas, so created by the
 *   migrator on every install: no configuration using it works anywhere. None:
 *   the audit trail sits in the engine's own namespace.
 * - WARNED now: every other such name. A configuration using it works on some
 *   engine. Within it, the names only PostgreSQL holds (in `public`, not on
 *   SQLite), and the names both engines hold only by raw DDL, created on
 *   demand; every remaining one is held by SQLite alone.
 *
 * Left out of both: names under the `auth_` and `system_` prefixes (refused by
 * their own rule), and names the table-name sanitizer can never produce (a
 * leading or doubled underscore).
 */

import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'
import { is } from 'drizzle-orm'
import {
  PgMaterializedView,
  PgTable,
  PgView,
  getMaterializedViewConfig as getPgMaterializedViewConfig,
  getTableConfig as getPgTableConfig,
  getViewConfig as getPgViewConfig,
} from 'drizzle-orm/pg-core'
import {
  SQLiteTable,
  SQLiteView,
  getTableConfig as getSqliteTableConfig,
  getViewConfig as getSqliteViewConfig,
} from 'drizzle-orm/sqlite-core'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  ON_DEMAND_ENGINE_RELATION_NAMES,
  POSTGRES_HELD_ENGINE_RELATION_NAMES,
  REFUSED_ENGINE_RELATION_NAMES,
  WARNED_ENGINE_RELATION_NAMES,
} from '@/domain/models/app/tables/engine-relation-names'
import { ADMIN_SEARCH_FTS_TABLE } from '@/infrastructure/database/lookup/admin-search-fts-ddl'
import { NOTIFICATION_KEY_TABLE } from '@/infrastructure/database/notification-signature'
import { POSTGRES_OBJECTS_TABLE } from '@/infrastructure/database/schema/postgres-objects-record'
import * as postgresSchema from './schema'
import * as sqliteSchema from './schema-sqlite'

/**
 * One relation, where it lives: `schema` is PostgreSQL's (`undefined` on
 * SQLite); `raw` when created by raw DDL rather than declared to Drizzle.
 */
type Relation = {
  readonly dialect: 'postgres' | 'sqlite'
  readonly schema?: string
  readonly name: string
  readonly raw?: true
}

const postgresRelations = (): readonly Relation[] =>
  Object.values(postgresSchema).flatMap((value): readonly Relation[] => {
    if (is(value, PgTable)) {
      const config = getPgTableConfig(value)
      const schema = config.schema ?? 'public'
      const hasPrimaryKey =
        config.columns.some((column) => column.primary) || config.primaryKeys.length > 0
      const primaryKeyIndex =
        config.primaryKeys[0]?.getName() ?? (hasPrimaryKey ? `${config.name}_pkey` : undefined)
      return [
        config.name,
        ...config.indexes.map((index) => index.config.name ?? ''),
        ...config.uniqueConstraints.map((unique) => unique.getName() ?? ''),
        ...config.columns.flatMap((column) =>
          column.isUnique ? [column.uniqueName ?? `${config.name}_${column.name}_unique`] : []
        ),
        ...(primaryKeyIndex === undefined ? [] : [primaryKeyIndex]),
      ].map((name) => ({ dialect: 'postgres', schema, name }))
    }
    if (is(value, PgView)) {
      const config = getPgViewConfig(value)
      return [{ dialect: 'postgres', schema: config.schema ?? 'public', name: config.name }]
    }
    if (is(value, PgMaterializedView)) {
      const config = getPgMaterializedViewConfig(value)
      return [{ dialect: 'postgres', schema: config.schema ?? 'public', name: config.name }]
    }
    return []
  })

const sqliteRelations = (): readonly Relation[] =>
  Object.values(sqliteSchema).flatMap((value): readonly Relation[] => {
    if (is(value, SQLiteTable)) {
      const config = getSqliteTableConfig(value)
      return [
        config.name,
        ...config.indexes.map((index) => index.config.name),
        ...config.uniqueConstraints.map((unique) => unique.getName() ?? ''),
        ...config.columns.flatMap((column) =>
          column.isUnique ? [column.uniqueName ?? `${config.name}_${column.name}_unique`] : []
        ),
      ].map((name) => ({ dialect: 'sqlite', name }))
    }
    if (is(value, SQLiteView)) {
      return [{ dialect: 'sqlite', name: getSqliteViewConfig(value).name }]
    }
    return []
  })

/** `"system"."x"` → `{ schema: 'system', name: 'x' }`; an unqualified name has no schema. */
const parseIdentifier = (raw: string): { readonly schema?: string; readonly name: string } => {
  const parts = raw.split('.').map((part) => part.replaceAll('"', ''))
  return parts.length === 2 ? { schema: parts[0], name: parts[1] ?? '' } : { name: parts[0] ?? '' }
}

/**
 * The relations the engine creates by raw DDL with a literal name, read from
 * its own source: a `CREATE … IF NOT EXISTS` naming a schema-qualified
 * relation (or an index ON one) is PostgreSQL's; an unqualified one is
 * SQLite's. A name built from a constant is listed by {@link rawDdlConstants}.
 */
const rawDdlRelations = async (): Promise<readonly Relation[]> => {
  const statement =
    /CREATE\s+(?:UNIQUE\s+)?(?:INDEX|TABLE|VIEW|VIRTUAL\s+TABLE)\s+IF\s+NOT\s+EXISTS\s+((?:"?\w+"?\.)?"?\w+"?)(?:\s+ON\s+((?:"?\w+"?\.)?"?\w+"?))?/g
  const files = await Array.fromAsync(new Glob('src/infrastructure/**/*.ts').scan('.'))
  const sources = files.filter(
    (file) => !file.endsWith('.test.ts') && !file.includes('__fixtures__')
  )
  const texts = await Promise.all(sources.map((file) => Bun.file(file).text()))
  return texts.flatMap((text) =>
    [...text.matchAll(statement)].map((match): Relation => {
      const relation = parseIdentifier(match[1] ?? '')
      const target = match[2] === undefined ? undefined : parseIdentifier(match[2])
      const schema = relation.schema ?? target?.schema
      return schema === undefined
        ? { dialect: 'sqlite', name: relation.name, raw: true }
        : { dialect: 'postgres', schema, name: relation.name, raw: true }
    })
  )
}

/** The raw-DDL relations whose name is a constant, which the source scan cannot read. */
const rawDdlConstants = (): readonly Relation[] => [
  { dialect: 'sqlite', name: ADMIN_SEARCH_FTS_TABLE, raw: true },
  ...[POSTGRES_OBJECTS_TABLE, NOTIFICATION_KEY_TABLE].map((identifier): Relation => ({
    dialect: 'postgres',
    ...parseIdentifier(identifier),
    raw: true,
  })),
]

/** Whether an app table could be stored under `name`: the sanitizer maps it to itself, outside the engine's prefixes. */
const reachable = (name: string): boolean =>
  sanitizeTableName(name) === name && !name.startsWith('auth_') && !name.startsWith('system_')

const inPublic = (relation: Relation): boolean =>
  relation.dialect === 'postgres' && relation.schema === 'public'

const onSqlite = (relation: Relation): boolean => relation.dialect === 'sqlite'

const census = async () => {
  const relations = [
    ...postgresRelations(),
    ...sqliteRelations(),
    ...(await rawDdlRelations()),
    ...rawDdlConstants(),
  ]
  const namesOf = (keep: (relation: Relation) => boolean): ReadonlySet<string> =>
    new Set(
      relations
        .filter(keep)
        .map((relation) => relation.name.toLowerCase())
        .filter(reachable)
    )
  const postgres = namesOf(inPublic)
  const sqlite = namesOf(onSqlite)
  const postgresDrizzle = namesOf((relation) => inPublic(relation) && relation.raw !== true)
  const sqliteDrizzle = namesOf((relation) => onSqlite(relation) && relation.raw !== true)
  const refused = new Set([...postgresDrizzle].filter((name) => sqliteDrizzle.has(name)))
  const warned = new Set([...postgres, ...sqlite].filter((name) => !refused.has(name)))
  const postgresHeld = new Set([...warned].filter((name) => !sqlite.has(name)))
  const onDemand = new Set([...warned].filter((name) => postgres.has(name) && sqlite.has(name)))
  return { relations, refused, warned, postgresHeld, onDemand }
}

const sorted = (names: Iterable<string>): readonly string[] => [...names].sort()

describe('the names no app table may take, derived from the engine schema', () => {
  test('the enumeration finds the engine relations at all', async () => {
    const { relations, refused, warned } = await census()
    // A census that reads nothing would make every list pass as empty.
    expect(relations.filter((relation) => relation.dialect === 'postgres').length).toBeGreaterThan(
      100
    )
    expect(relations.filter((relation) => relation.dialect === 'sqlite').length).toBeGreaterThan(
      100
    )
    // The audit trail lives in the engine's own namespace on both engines, so
    // its name is the author's: the census must see it there and not in theirs.
    expect(relations).toContainEqual({ dialect: 'postgres', schema: 'system', name: 'audit_log' })
    expect(relations).toContainEqual({ dialect: 'sqlite', name: 'system_audit_log' })
    expect(refused.has('audit_log')).toBe(false)
    expect(warned.has('audit_log')).toBe(false)
    expect(warned.size).toBeGreaterThan(100)
  })

  test('the refused list equals the relations both engines create on every install', async () => {
    const { refused } = await census()
    expect(sorted(REFUSED_ENGINE_RELATION_NAMES.keys())).toEqual(sorted(refused))
  })

  test('the warned list equals every other engine relation an app table could take', async () => {
    const { warned } = await census()
    expect(sorted(WARNED_ENGINE_RELATION_NAMES)).toEqual(sorted(warned))
  })

  test('every engine relation name is on exactly one of the two lists', async () => {
    const { relations } = await census()
    const names = new Set(
      relations
        .filter((relation) => onSqlite(relation) || inPublic(relation))
        .map((relation) => relation.name.toLowerCase())
        .filter(reachable)
    )
    for (const name of names) {
      const lists = [
        REFUSED_ENGINE_RELATION_NAMES.has(name),
        WARNED_ENGINE_RELATION_NAMES.has(name),
      ]
      expect(lists.filter(Boolean), name).toHaveLength(1)
    }
  })

  test('the PostgreSQL-held list equals the warned names SQLite does not hold', async () => {
    const { postgresHeld } = await census()
    expect(sorted(POSTGRES_HELD_ENGINE_RELATION_NAMES)).toEqual(sorted(postgresHeld))
  })

  test('the on-demand list equals the warned names both engines hold by raw DDL', async () => {
    const { onDemand } = await census()
    expect(sorted(ON_DEMAND_ENGINE_RELATION_NAMES)).toEqual(sorted(onDemand))
  })

  test('the raw-DDL scan reads both the qualified and the unqualified statements', async () => {
    const raw = await rawDdlRelations()
    expect(raw).toContainEqual({
      dialect: 'postgres',
      schema: 'public',
      name: 'idx_webhook_deliveries_webhook_name',
      raw: true,
    })
    expect(raw).toContainEqual({ dialect: 'sqlite', name: 'idx_user_access_user_id', raw: true })
  })
})
