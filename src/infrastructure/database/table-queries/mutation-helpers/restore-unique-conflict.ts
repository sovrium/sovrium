/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether bringing records back from the trash would leave two live records
 * sharing the value of a `unique` field.
 *
 * Uniqueness covers live records only, so a trashed record may hold a value a
 * live record has taken since. Restoring it would duplicate that value; so would
 * restoring, together, two trashed records sharing one. The check runs BEFORE
 * the write, inside the restore's transaction, and names the field so the
 * caller learns what to change. The live-rows unique index stays the backstop:
 * a concurrent write the check could not see is still refused by the database.
 *
 * The unique fields are read from the live catalog — the live-rows unique
 * indexes `<table>_<field>_key … WHERE deleted_at IS NULL` — so the check needs
 * no config and agrees with what the database enforces. On a table whose
 * records belong to organisations such an index is closed by the organisation
 * (`<field>, organization_id`), and two records collide inside one alone.
 */

import { sql, type SQL } from 'drizzle-orm'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import {
  languageUniqueLabel,
  languageUniqueTargetOf,
} from '@/domain/models/app/tables/translatable-unique-service'
import { getBaseTableName } from '@/infrastructure/database/lookup/lookup-view-generators'
import { type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { isLiveUniqueIndexName } from '@/infrastructure/database/sql/sql-shared-unique-names'
import { languageValueSqlOn } from '@/infrastructure/database/sql/translatable-value-sql'
import {
  belongsToTenantTable,
  tenantRelation,
  type TenantDialect,
} from '../statement/tenant-relation'
import { databaseTableName } from '../statement/validation'

/** One value a live-rows unique index holds: the expression it reads, and how an answer names it. */
interface UniqueTarget {
  /** The value as SQL, read on a row alias of the table. */
  readonly value: (alias: 'r' | 'o') => SQL
  readonly label: string
  /** Whether it holds inside each organisation rather than over every row. */
  readonly insideEach: boolean
}

/** The rows of a table a catalog read names, and whether each belongs to an organisation. */
interface CatalogRead {
  readonly relation: string
  readonly base: string
  readonly ofOrganizations: boolean
}

/**
 * The unique indexes of PostgreSQL holding one field: over one column or, on a
 * table of organisations, over that column closed by the organisation.
 */
const indexesOnPostgres = ({ relation, base, ofOrganizations }: CatalogRead): SQL => {
  const closing = sql`(SELECT c.attname FROM pg_attribute c WHERE c.attrelid = t.oid AND c.attnum = i.indkey[1])`
  const column = ofOrganizations ? sql`, ${closing} AS closing` : sql``
  const oneField = ofOrganizations
    ? sql`(i.indnatts = 1 OR (i.indnatts = 2 AND ${closing} = ${ORGANIZATION_COLUMN}))`
    : sql`i.indnatts = 1`
  return sql`SELECT t.relname AS rel, ic.relname AS name, a.attname AS col, pg_get_indexdef(i.indexrelid) AS def${column} FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0] WHERE i.indisunique AND ${oneField} AND i.indpred IS NOT NULL AND n.nspname = 'public' AND t.relname IN (${relation}, ${base})`
}

/** {@link indexesOnPostgres} on SQLite, which lists an index once per column it holds. */
const indexesOnSqlite = ({ relation, base, ofOrganizations }: CatalogRead): SQL => {
  const width = sql`(SELECT COUNT(*) FROM pragma_index_info(il.name))`
  const closing = sql`(SELECT c.name FROM pragma_index_info(il.name) AS c WHERE c.seqno = 1)`
  const column = ofOrganizations ? sql`, ${closing} AS closing` : sql``
  const oneField = ofOrganizations
    ? sql`ii.seqno = 0 AND (${width} = 1 OR (${width} = 2 AND ${closing} = ${ORGANIZATION_COLUMN}))`
    : sql`${width} = 1`
  return sql`SELECT m.name AS rel, il.name AS name, ii.name AS col, x.sql AS def${column} FROM sqlite_master AS m JOIN pragma_index_list(m.name) AS il JOIN pragma_index_info(il.name) AS ii LEFT JOIN sqlite_master AS x ON x.type = 'index' AND x.name = il.name WHERE m.type = 'table' AND m.name IN (${relation}, ${base}) AND il."unique" = 1 AND il.partial = 1 AND ${oneField}`
}

/**
 * The live-rows unique indexes of `tableName`'s rows holding one field, with
 * their stored definition: `col` is the column, or `null` for an expression
 * index, and `closing` the organisation's column where one closes the index.
 */
const liveUniqueIndexes = async (
  runner: Readonly<RawSqlRunner>,
  dialect: TenantDialect,
  tableName: string
): Promise<readonly Record<string, unknown>[]> => {
  const relation = databaseTableName(tableName)
  const read: CatalogRead = {
    relation,
    base: getBaseTableName(relation),
    ofOrganizations: belongsToTenantTable(dialect, tableName),
  }
  const statement = dialect.kind !== 'sqlite' ? indexesOnPostgres(read) : indexesOnSqlite(read)
  return executeRawOn(dialect.kind, runner, statement)
}

/**
 * What one catalog row holds unique, or `undefined` for an index the engine
 * did not make: a plain field's `<table>_<field>_key`, or a translatable
 * field's `<table>_<field>_<code>_key` over one language ([internal ref] A1), whose
 * field and language are read back from the name and confirmed by the stored
 * definition.
 */
const targetOf = (
  dialect: TenantDialect,
  row: Record<string, unknown>
): UniqueTarget | undefined => {
  const name = String(row['name'])
  const rel = String(row['rel'])
  const { col } = row
  const insideEach = row['closing'] === ORGANIZATION_COLUMN
  if (typeof col === 'string') {
    if (!isLiveUniqueIndexName(name, rel, col)) return undefined
    const value: UniqueTarget['value'] = (alias) =>
      sql`${sql.identifier(alias)}.${sql.identifier(col)}`
    return { value, label: col, insideEach }
  }
  const def = String(row['def'] ?? '')
  const candidate = /^(.+)_[a-z]{2}_key$/.exec(name.slice(rel.length + 1))?.[1]
  const target =
    candidate === undefined ? undefined : languageUniqueTargetOf(name, rel, [candidate])
  if (target === undefined || !def.includes(target.field) || !def.includes(target.code)) {
    return undefined
  }
  return {
    value: (alias) => languageValueSqlOn(dialect.kind, target.field, target.code, alias),
    label: languageUniqueLabel(target.field, target.code),
    insideEach,
  }
}

/** Two rows of one organisation, for a rule holding inside each: a row of none collides with none. */
const ofOneOrganization = ({ insideEach }: UniqueTarget): SQL =>
  insideEach
    ? sql` AND o.${sql.identifier(ORGANIZATION_COLUMN)} = r.${sql.identifier(ORGANIZATION_COLUMN)}`
    : sql``

/**
 * The first unique field whose value one of `recordIds` would share, once
 * restored, with a live record or with another of `recordIds` — or `undefined`
 * when the restore duplicates nothing. `recordIds` are the trashed records the
 * restore is about to bring back. A translatable field is named with the
 * language it would collide in, `slug (fr)`.
 */
export const findRestoreUniqueConflict = async (
  runner: Readonly<RawSqlRunner>,
  dialect: TenantDialect,
  tableName: string,
  recordIds: readonly string[]
): Promise<string | undefined> => {
  if (recordIds.length === 0) return undefined
  const targets = (await liveUniqueIndexes(runner, dialect, tableName)).flatMap((row) => {
    const target = targetOf(dialect, row)
    return target === undefined ? [] : [target]
  })
  // Within one organisation: a value another one holds is no conflict.
  const mineOf = tenantRelation(dialect, tableName, sql.raw('r'))
  const othersOf = tenantRelation(dialect, tableName, sql.raw('o'))
  const ids = sql.join(
    recordIds.map((id) => sql`${id}`),
    sql.raw(', ')
  )
  for (const target of targets) {
    const mine = target.value('r')
    const other = target.value('o')
    const hits = await executeRawOn(
      dialect.kind,
      runner,
      sql`SELECT 1 AS hit FROM ${mineOf} WHERE r.id IN (${ids}) AND ${mine} IS NOT NULL AND EXISTS (SELECT 1 FROM ${othersOf} WHERE ${other} = ${mine} AND o.id <> r.id${ofOneOrganization(target)} AND (o.deleted_at IS NULL OR o.id IN (${ids}))) LIMIT 1`
    )
    if ((hits as readonly unknown[]).length > 0) return target.label
  }
  return undefined
}
