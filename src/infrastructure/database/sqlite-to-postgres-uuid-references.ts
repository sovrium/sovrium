/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { quote, type Sql } from './sqlite-to-postgres-copy-statements'
import {
  UUID_REFERENCE_CENSUS,
  type CensusOnly,
  type CensusRelation,
  type UuidReference,
} from './sqlite-to-postgres-uuid-reference-census'

/**
 * The engine's text references to a record of a UUID-keyed table, spelled as
 * the copied key is.
 *
 * Engines before this one wrote a SQLite UUID id as 32 hex characters. The
 * copy writes such a key, and every link to it, in the 8-4-4-4-12 form a
 * PostgreSQL `uuid` column holds (`convertSqliteCell`). The engine's own
 * tables name a record by text instead — every place the census lists
 * (`sqlite-to-postgres-uuid-reference-census.ts`), and the operator search
 * index's `<table>:<id>` key and its link — so they are rewritten the same way,
 * for the tables whose key is a `uuid`, or the history, the comments, an
 * approval's lock or an access grant would look the record up under a
 * spelling it no longer has. A text key is copied as it is, so its references
 * are left as they are; an app table is never rewritten. Runs inside the
 * copy's transaction, after every row is in: every value is bound, every
 * identifier comes from the census and is quoted, and a relation the database
 * does not hold (one created on first use) is skipped.
 */

/** 32 hex digits, the spelling a SQLite default wrote: a POSIX pattern for PostgreSQL. */
export const SQLITE_HEX_UUID = '^[0-9a-fA-F]{32}$'

/** One statement: its text and its bound values. */
export interface Statement {
  readonly text: string
  readonly params: readonly string[]
}

/** One placeholder per bound name, numbered from `from`. */
const placeholders = (names: readonly string[], from: number): string =>
  names.map((_, index) => `$${from + index}`).join(', ')

const relationOf = ({ schema, table }: CensusRelation): string => `${quote(schema)}.${quote(table)}`

/** ` AND <column> = $<n>` for a row filter, or nothing. */
const onlyClause = (only: CensusOnly | undefined, index: number): string =>
  only === undefined ? '' : ` AND ${quote(only.column)} = $${index}`

const onlyParams = (only: CensusOnly | undefined): readonly string[] =>
  only === undefined ? [] : [only.value]

/**
 * The table-name expression of a column reference: its column, or a key of
 * its JSON column, the key bound at `$2`.
 */
const tableExpression = (table: { readonly column: string; readonly jsonKey?: string }): string =>
  table.jsonKey === undefined ? quote(table.column) : `${quote(table.column)} ->> $2::text`

const jsonKeyParams = (table: { readonly jsonKey?: string }): readonly string[] =>
  table.jsonKey === undefined ? [] : [table.jsonKey]

/** The distinct table names `reference` holds a 32-hex id for. */
export const namesStatement = (reference: UuidReference): Statement => {
  const relation = relationOf(reference.relation)
  if (reference.kind === 'array') {
    return {
      text: `SELECT DISTINCT ${quote(reference.table.column)} AS name FROM ${relation}
        WHERE EXISTS (SELECT 1 FROM unnest(${quote(reference.id)}) AS e(v) WHERE e.v ~ $1)`,
      params: [SQLITE_HEX_UUID],
    }
  }
  if (reference.kind === 'embedded') {
    return {
      text: `SELECT DISTINCT s.g[2] AS name FROM (
          SELECT regexp_match(${quote(reference.column)}, $1) AS g FROM ${relation}
           WHERE TRUE${onlyClause(reference.only, 2)}) AS s
        WHERE s.g IS NOT NULL`,
      params: [reference.pattern, ...onlyParams(reference.only)],
    }
  }
  const keyParams = jsonKeyParams(reference.table)
  return {
    text: `SELECT DISTINCT ${tableExpression(reference.table)} AS name FROM ${relation}
      WHERE ${quote(reference.id)} ~ $1${onlyClause(reference.only, 2 + keyParams.length)}`,
    params: [SQLITE_HEX_UUID, ...keyParams, ...onlyParams(reference.only)],
  }
}

/** The rewrite of `reference` for the table names `names`, each spelled as it is stored. */
export const rewriteStatement = (reference: UuidReference, names: readonly string[]): Statement => {
  const relation = relationOf(reference.relation)
  if (reference.kind === 'array') {
    const id = quote(reference.id)
    return {
      text: `UPDATE ${relation}
          SET ${id} = ARRAY(SELECT CASE WHEN e.v ~ $1 THEN e.v::uuid::text ELSE e.v END
                              FROM unnest(${id}) WITH ORDINALITY AS e(v, n) ORDER BY e.n)
        WHERE ${quote(reference.table.column)} IN (${placeholders(names, 2)})
          AND EXISTS (SELECT 1 FROM unnest(${id}) AS f(v) WHERE f.v ~ $1)`,
      params: [SQLITE_HEX_UUID, ...names],
    }
  }
  if (reference.kind === 'embedded') {
    const column = quote(reference.column)
    const onlyAt = 2 + names.length
    return {
      text: `UPDATE ${relation} AS r
          SET ${column} = s.g[1] || s.g[3]::uuid::text || s.g[4]
         FROM (SELECT ctid AS row_ctid, regexp_match(${column}, $1) AS g FROM ${relation}
                WHERE TRUE${onlyClause(reference.only, onlyAt)}) AS s
        WHERE r.ctid = s.row_ctid AND s.g IS NOT NULL AND s.g[2] IN (${placeholders(names, 2)})`,
      params: [reference.pattern, ...names, ...onlyParams(reference.only)],
    }
  }
  const id = quote(reference.id)
  const keyParams = jsonKeyParams(reference.table)
  const namesAt = 2 + keyParams.length
  return {
    text: `UPDATE ${relation} SET ${id} = ${id}::uuid::text
      WHERE ${id} ~ $1 AND ${tableExpression(reference.table)} IN (${placeholders(names, namesAt)})${onlyClause(reference.only, namesAt + names.length)}`,
    params: [SQLITE_HEX_UUID, ...keyParams, ...names, ...onlyParams(reference.only)],
  }
}

/** The tables of the app whose key is a PostgreSQL `uuid`, by their sanitized name. */
const uuidKeyedTables = async (tx: Sql): Promise<ReadonlySet<string>> => {
  const rows = (await tx.unsafe(
    `SELECT table_name AS name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'id' AND data_type = 'uuid'`
  )) as readonly { readonly name: string }[]
  // A view-backed table keeps its rows in `<name>_base`; its references name `<name>`.
  return new Set(rows.flatMap(({ name }) => [name, name.replace(/_base$/, '')]))
}

/**
 * The app's tables by their id, written as text, to their sanitized name.
 *
 * A record reached through `/api/tables/<id>/...` stores its table as that id
 * (`'1'`), not as its name, so a stored table is resolved through this map
 * before it is matched against the UUID-keyed tables. Read from the config
 * snapshot the PostgreSQL schema build has just written for the restored
 * config (`system.schema_checksum` is never copied from the backup).
 */
const tableIdsByText = async (tx: Sql): Promise<ReadonlyMap<string, string>> => {
  if (!(await holdsBaseTable(tx, { schema: 'system', table: 'schema_checksum' }))) return new Map()
  const rows = (await tx.unsafe(
    `SELECT t.value ->> 'id' AS id, t.value ->> 'name' AS name
       FROM system.schema_checksum AS c,
            jsonb_array_elements(CASE WHEN jsonb_typeof(c.schema -> 'tables') = 'array'
                                      THEN c.schema -> 'tables' ELSE '[]'::jsonb END) AS t
      WHERE c.id = 'singleton'`
  )) as readonly { readonly id: unknown; readonly name: unknown }[]
  return new Map(
    rows.flatMap(({ id, name }) =>
      typeof id === 'string' && typeof name === 'string'
        ? [[id, sanitizeTableName(name)] as const]
        : []
    )
  )
}

/**
 * Whether a stored table names a UUID-keyed table, by its name or, through
 * `tableIds`, by its id.
 */
export const namesUuidTable = (
  stored: string,
  uuidTables: ReadonlySet<string>,
  tableIds: ReadonlyMap<string, string> = new Map()
): boolean => uuidTables.has(tableIds.get(stored) ?? sanitizeTableName(stored))

/** Whether the database holds `relation` as a base table. */
const holdsBaseTable = async (tx: Sql, relation: CensusRelation): Promise<boolean> => {
  const rows = (await tx.unsafe(
    `SELECT 1 FROM information_schema.tables
      WHERE table_schema = $1 AND table_name = $2 AND table_type = 'BASE TABLE'`,
    [relation.schema, relation.table]
  )) as readonly unknown[]
  return rows.length > 0
}

const run = async (tx: Sql, statement: Statement): Promise<readonly Record<string, unknown>[]> =>
  (await tx.unsafe(statement.text, [...statement.params])) as readonly Record<string, unknown>[]

/** Rewrite one census entry, for the stored table names that name a UUID-keyed table. */
export const rewriteReference = async (
  tx: Sql,
  reference: UuidReference,
  uuidTables: ReadonlySet<string>,
  tableIds: ReadonlyMap<string, string> = new Map()
): Promise<void> => {
  if (!(await holdsBaseTable(tx, reference.relation))) return
  const names = (await run(tx, namesStatement(reference)))
    .map((row) => row['name'])
    .filter((name): name is string => typeof name === 'string')
    .filter((name) => namesUuidTable(name, uuidTables, tableIds))
  if (names.length === 0) return
  await run(tx, rewriteStatement(reference, names))
}

/** The operator search index's record rows: key `<table>:<id>`, link `…?record=<id>`. */
const rewriteSearchIndex = async (
  tx: Sql,
  uuidTables: ReadonlySet<string>,
  tableIds: ReadonlyMap<string, string>
): Promise<void> => {
  if (!(await holdsBaseTable(tx, { schema: 'system', table: '_admin_search_index' }))) return
  const rows = (await tx.unsafe(
    `SELECT DISTINCT split_part(entity_id, ':', 1) AS name FROM system._admin_search_index
      WHERE type = 'record' AND substr(entity_id, strpos(entity_id, ':') + 1) ~ $1`,
    [SQLITE_HEX_UUID]
  )) as readonly { readonly name: string }[]
  const names = rows
    .map(({ name }) => name)
    .filter((name) => namesUuidTable(name, uuidTables, tableIds))
  if (names.length === 0) return
  await tx.unsafe(
    `UPDATE system._admin_search_index AS i
        SET entity_id = v.name || ':' || v.hyphenated,
            href = replace(i.href, v.hex, v.hyphenated)
       FROM (SELECT id,
                    split_part(entity_id, ':', 1) AS name,
                    substr(entity_id, strpos(entity_id, ':') + 1) AS hex,
                    substr(entity_id, strpos(entity_id, ':') + 1)::uuid::text AS hyphenated
               FROM system._admin_search_index
              WHERE type = 'record' AND substr(entity_id, strpos(entity_id, ':') + 1) ~ $1
                AND split_part(entity_id, ':', 1) IN (${placeholders(names, 2)})) AS v
      WHERE i.id = v.id`,
    [SQLITE_HEX_UUID, ...names]
  )
}

/** Rewrite every text reference to a record of a UUID-keyed table into the 8-4-4-4-12 form. */
export const normaliseUuidReferences = async (
  tx: Sql,
  census: readonly UuidReference[] = UUID_REFERENCE_CENSUS
): Promise<void> => {
  const uuidTables = await uuidKeyedTables(tx)
  if (uuidTables.size === 0) return
  const tableIds = await tableIdsByText(tx)
  for (const reference of census) {
    await rewriteReference(tx, reference, uuidTables, tableIds)
  }
  await rewriteSearchIndex(tx, uuidTables, tableIds)
}
