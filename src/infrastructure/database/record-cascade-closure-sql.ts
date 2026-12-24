/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records the database deletes along with the ones a delete removes: every
 * row linked to them by a foreign key declared `ON DELETE CASCADE` (a
 * relationship field with `onDelete: 'cascade'`, a cascading composite foreign
 * key), followed down every level of the cascade.
 *
 * It is read BEFORE the delete, on the delete's own transaction: afterwards
 * the rows are gone and nothing names them any more. The links are read from
 * the database's own catalogue, which is what decides the cascade, so a link
 * that only clears its column (`set-null`) or refuses the delete (`restrict`,
 * no action) is never followed. Every value is bound; the only identifiers
 * written into a statement are the table and column names the catalogue holds.
 *
 * The walk keeps the records it has reached, keyed by table and id, and only
 * follows the ones it has not seen, so a table cascading to itself or two
 * tables cascading to each other end when no new record turns up.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { FORGET_SLICE } from '@/infrastructure/database/ai-compute-status-sql'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { getExistingColumnNames } from '@/infrastructure/database/sql/dialect-introspection'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** Record ids per table, by the table's database name. */
export type RecordSet = ReadonlyMap<string, ReadonlySet<string>>

/** The transaction a walk reads on. */
export interface CascadeReader {
  readonly tx: Readonly<RawSqlRunner>
  readonly dialect: Dialect
}

/** The rows linked to the rows `ids` of `parent`, as child table and ids, one entry per link. */
export type ChildrenOf = (
  parent: string,
  ids: readonly string[]
) => Promise<ReadonlyArray<readonly [string, readonly string[]]>>

/** `ids` added to the set of `table`. */
const withIds = (records: RecordSet, table: string, ids: Iterable<string>): RecordSet => {
  const added = [...ids]
  return added.length === 0
    ? records
    : new Map([...records, [table, new Set([...(records.get(table) ?? []), ...added])]])
}

/** The ids of `found` that `seen` does not hold yet, per table. */
const unseen = (
  seen: RecordSet,
  found: ReadonlyArray<readonly [string, readonly string[]]>
): RecordSet =>
  found.reduce<RecordSet>(
    (acc, [table, ids]) =>
      withIds(
        acc,
        table,
        ids.filter((id) => seen.get(table)?.has(id) !== true)
      ),
    new Map()
  )

/** `each` over `items`, one at a time: the statements share one transaction. */
const inTurn = <T, R>(items: readonly T[], each: (item: T) => Promise<R>): Promise<readonly R[]> =>
  items.reduce<Promise<readonly R[]>>(
    async (previous, item) => [...(await previous), await each(item)],
    Promise.resolve([])
  )

/**
 * Every record reached from `start` through `childrenOf`, `start` and `known`
 * left out, each table and id once. `maxDepth` stops the walk after that many
 * levels; without it the walk ends when a level finds nothing it has not seen.
 */
export const followCascades = async (input: {
  readonly start: RecordSet
  readonly childrenOf: ChildrenOf
  readonly known?: RecordSet
  readonly maxDepth?: number
}): Promise<RecordSet> => {
  const step = async (
    frontier: RecordSet,
    seen: RecordSet,
    reached: RecordSet,
    depth: number
  ): Promise<RecordSet> => {
    if (frontier.size === 0 || (input.maxDepth !== undefined && depth >= input.maxDepth)) {
      return reached
    }
    const found = (
      await inTurn([...frontier], ([table, ids]) => input.childrenOf(table, [...ids]))
    ).flat()
    const next = unseen(seen, found)
    const merge = (into: RecordSet): RecordSet =>
      [...next].reduce((acc, [table, ids]) => withIds(acc, table, ids), into)
    return step(next, merge(seen), merge(reached), depth + 1)
  }
  const seen = [...(input.known ?? [])].reduce(
    (acc, [table, ids]) => withIds(acc, table, ids),
    input.start
  )
  return step(input.start, seen, new Map(), 0)
}

/** One `ON DELETE CASCADE` link to a table: the child table and its column pairs. */
interface CascadeLink {
  /** The child table's database name. */
  readonly child: string
  /** The relation holding its rows and the link: the table, or `<name>_base` behind its view. */
  readonly relation: string
  readonly pairs: ReadonlyArray<{ readonly childColumn: string; readonly parentColumn: string }>
}

/**
 * The catalogue rows naming each cascading link to `relation`, one row per
 * column pair. A table read through a view keeps its rows, and the links to
 * and from them, in `<name>_base`: a link to that relation is a link to the
 * table, and a child so stored is named by its table. The suffix counts only
 * where the view exists: a table may be named that way itself.
 */
const cascadeLinkRows = (
  { tx, dialect }: CascadeReader,
  relation: string
): Promise<readonly Record<string, unknown>[]> =>
  dialect.kind === 'sqlite'
    ? executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT m.name AS relation, f.id AS link, f.seq AS ord, f."from" AS child_column,
                   COALESCE(f."to", 'id') AS parent_column,
                   (SELECT v.name FROM sqlite_master v
                    WHERE v.type = 'view' AND v.name || '_base' = m.name) AS view_name
            FROM sqlite_master m, pragma_foreign_key_list(m.name) f
            WHERE m.type = 'table' AND upper(f.on_delete) = 'CASCADE'
              AND (f."table" = ${relation} OR f."table" = (
                SELECT p.name || '_base' FROM sqlite_master p
                WHERE p.type = 'view' AND p.name = ${relation}))
            ORDER BY m.name, f.id, f.seq`
      )
    : executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT cl.relname AS relation, con.oid::text AS link, k.ord AS ord,
                   ca.attname AS child_column, pa.attname AS parent_column,
                   (SELECT v.relname FROM pg_class v
                    WHERE v.relkind = 'v' AND v.relnamespace = cl.relnamespace
                      AND v.relname || '_base' = cl.relname) AS view_name
            FROM pg_constraint con
            JOIN pg_class cl ON cl.oid = con.conrelid
            JOIN pg_namespace ns ON ns.oid = cl.relnamespace
            CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(child_att, parent_att, ord)
            JOIN pg_attribute ca ON ca.attrelid = con.conrelid AND ca.attnum = k.child_att
            JOIN pg_attribute pa ON pa.attrelid = con.confrelid AND pa.attnum = k.parent_att
            WHERE con.contype = 'f' AND con.confdeltype = 'c'
              AND ns.nspname = current_schema()
              AND con.confrelid IN (
                SELECT p.oid FROM pg_class p
                WHERE p.relnamespace = cl.relnamespace AND p.relkind <> 'v'
                  AND (p.relname = ${relation} OR p.relname = (
                    SELECT pv.relname || '_base' FROM pg_class pv
                    WHERE pv.relkind = 'v' AND pv.relnamespace = p.relnamespace
                      AND pv.relname = ${relation})))
            ORDER BY cl.relname, con.oid, k.ord`
      )

/** The links declared `ON DELETE CASCADE` to `relation`, from the catalogue. */
const cascadeLinksTo = async (
  on: CascadeReader,
  relation: string
): Promise<readonly CascadeLink[]> => {
  const rows = await cascadeLinkRows(on, relation)
  const grouped = rows.reduce<ReadonlyMap<string, CascadeLink>>((acc, row) => {
    const relationName = String(row['relation'])
    const key = `${relationName}\u0000${String(row['link'])}`
    const pair = {
      childColumn: String(row['child_column']),
      parentColumn: String(row['parent_column']),
    }
    const link = acc.get(key) ?? {
      child: String(row['view_name'] ?? relationName),
      relation: relationName,
      pairs: [],
    }
    return new Map([...acc, [key, { ...link, pairs: [...link.pairs, pair] }]])
  }, new Map())
  return [...grouped.values()]
}

const CHILD = sql.identifier('c')
const PARENT = sql.identifier('p')

/** `p.id` among `ids`, compared as text so any id type binds the same way. */
const parentIdIn = (ids: readonly string[]): SQL =>
  sql`CAST(${PARENT}.${sql.identifier('id')} AS TEXT) IN (${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )})`

/** The ids of the rows of `link.child` linked to the rows of `parent` that `where` selects. */
const childIdsWhere = async (
  { tx, dialect }: CascadeReader,
  parent: string,
  link: CascadeLink,
  where: SQL
): Promise<readonly string[]> => {
  const joined = sql.join(
    link.pairs.map(
      (pair) =>
        sql`${CHILD}.${sql.identifier(pair.childColumn)} = ${PARENT}.${sql.identifier(pair.parentColumn)}`
    ),
    sql` AND `
  )
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT CAST(${CHILD}.${sql.identifier('id')} AS TEXT) AS id
        FROM ${sql.identifier(link.relation)} AS ${CHILD}
        JOIN ${sql.identifier(parent)} AS ${PARENT} ON ${joined}
        WHERE (${where})`
  )
  return rows.map((row) => String(row['id']))
}

/**
 * The rows the database deletes with the rows of `parent` each predicate of
 * `wheres` selects, one level down: per cascading link, the child table and
 * its ids. A child table with no `id` column holds no record an id names, and
 * is left out.
 */
const cascadedChildren = async (
  on: CascadeReader,
  links: (relation: string) => Promise<readonly CascadeLink[]>,
  parent: string,
  wheres: readonly SQL[]
): Promise<ReadonlyArray<readonly [string, readonly string[]]>> => {
  const keyed = await inTurn([...(await links(parent))], async (link) => {
    const columns = await getExistingColumnNames(on.dialect.kind, on.tx, link.relation, ['id'])
    const hasId = columns.has('id')
    if (!hasId) return [link.child, []] as const
    const found = await inTurn([...wheres], (where) => childIdsWhere(on, parent, link, where))
    return [link.child, found.flat()] as const
  })
  return keyed.filter(([, ids]) => ids.length > 0)
}

/** `ids` as `p.id IN (…)` predicates, {@link FORGET_SLICE} ids each. */
const idSlices = (ids: readonly string[]): readonly SQL[] =>
  Array.from({ length: Math.ceil(ids.length / FORGET_SLICE) }, (_, index) =>
    parentIdIn(ids.slice(index * FORGET_SLICE, (index + 1) * FORGET_SLICE))
  )

/**
 * Which rows of the table a delete removes: some ids, every row, or the rows
 * whose `columns` (one of them is enough) hold `value`.
 */
export type RemovedRows =
  | { readonly ids: readonly unknown[] }
  | { readonly all: true }
  | { readonly holding: { readonly columns: readonly string[]; readonly value: string } }

/** The predicates over the parent alias selecting `rows`; none when nothing is selected. */
const parentPredicates = (rows: RemovedRows): readonly SQL[] => {
  if ('ids' in rows) return idSlices(rows.ids.map(String))
  if ('all' in rows) return [sql`1 = 1`]
  const { columns, value } = rows.holding
  return columns.length === 0
    ? []
    : [
        sql.join(
          columns.map((column) => sql`${PARENT}.${sql.identifier(column)} = ${value}`),
          sql` OR `
        ),
      ]
}

/**
 * Every record the database deletes, at every level, with the rows of
 * `tableName` that `rows` names: read before the delete, on its transaction.
 * The rows named themselves are left out; a table is keyed by its database name.
 */
export const readCascadeClosure = async (
  on: CascadeReader,
  tableName: string,
  rows: RemovedRows
): Promise<RecordSet> => {
  const parent = sanitizeTableName(tableName)
  const predicates = parentPredicates(rows)
  if (predicates.length === 0) return new Map()
  const known = new Map<string, Promise<readonly CascadeLink[]>>()
  const links = (relation: string): Promise<readonly CascadeLink[]> => {
    const read = known.get(relation) ?? cascadeLinksTo(on, relation)
    known.set(relation, read)
    return read
  }
  const own: RecordSet =
    'ids' in rows ? withIds(new Map(), parent, rows.ids.map(String)) : new Map()
  const firstLevel = unseen(own, await cascadedChildren(on, links, parent, predicates))
  const deeper = await followCascades({
    start: firstLevel,
    known: own,
    childrenOf: (table, ids) => cascadedChildren(on, links, table, idSlices(ids)),
  })
  return [...deeper].reduce((acc, [table, ids]) => withIds(acc, table, ids), firstLevel)
}
