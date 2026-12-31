/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an account erasure leaves in place because the law keeps it, in an app
 * serving no organisations (`tables[].legalKeep`): until its years are over, a
 * record she filed stays and only her name goes.
 *
 * It runs before the sweep of her records, which then finds hers only where
 * nothing keeps them, and treats those as it treats any other. A record past
 * its years stays too while a kept one still links to it: the kept one would
 * lose what it stands on. And the links kept records hold to what does go are
 * emptied first, whatever they say should happen when their target is deleted.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { deletingColumnsOf, type PurgeTableAuthorship } from './account-purge-authorship'
import { isStillKept } from './legal-keep-sql'
import { readCascadeClosure, type RecordSet, type RemovedRows } from './record-cascade-closure-sql'
import { executeRawOn } from './sql/dialect-execute'
import { getExistingColumnNames } from './sql/dialect-introspection'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { TransactionOn } from './drizzle/layer'
import type { StoredLink } from '@/domain/models/app/auth/organization-erasure-service'
import type { KeptRecords } from '@/domain/models/app/tables/kept-records-service'

type KeptTable = PurgeTableAuthorship & { readonly kept: KeptRecords }

const isKept = (table: PurgeTableAuthorship): table is KeptTable => table.kept !== undefined

/** A kept table as the database holds it. */
interface StoredKept {
  readonly table: KeptTable
  readonly relation: string
  /** The columns saying who filed a record. */
  readonly authors: readonly string[]
  /** What a statement answers of a row: its id, or nothing where several fields are the key. */
  readonly answered: SQL
}

const storedKept = async (
  { tx, dialect }: TransactionOn,
  tables: readonly PurgeTableAuthorship[]
): Promise<readonly StoredKept[]> => {
  return inTurn(tables.filter(isKept), async (table) => {
    const relation = sanitizeTableName(table.name)
    const asked = ['id', ...table.createdByColumns]
    const found = await getExistingColumnNames(dialect.kind, tx, relation, asked)
    return {
      table,
      relation,
      authors: table.createdByColumns.filter((column) => found.has(column)),
      answered: found.has('id') ? sql`CAST(${sql.identifier('id')} AS TEXT)` : sql`NULL`,
    }
  })
}

const merged = (records: RecordSet, table: string, ids: readonly string[]): RecordSet =>
  new Map([...records, [table, new Set([...(records.get(table) ?? []), ...ids])]])

/** Take her name off the records of a table `where` selects; their ids, or `undefined` for none. */
const unname = async (
  { tx, dialect }: TransactionOn,
  userId: string,
  { relation, authors, answered }: StoredKept,
  where: SQL
): Promise<readonly string[] | undefined> => {
  const rows = await inTurn(authors, (column) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${sql.identifier(relation)} SET ${sql.identifier(column)} = NULL
          WHERE ${sql.identifier(column)} = ${userId} AND ${where} RETURNING ${answered} AS id`
    )
  )
  const touched = rows.flat()
  return touched.length === 0
    ? undefined
    : touched.flatMap(({ id }) => (id === null || id === undefined ? [] : [String(id)]))
}

/** The row `linking` of a link's table names the row of `target`, both relations or aliases. */
const joins = ({ columns }: StoredLink, linking: string, target: string): SQL =>
  sql.join(
    columns.map(
      ({ held, names }) =>
        sql`${sql.identifier(linking)}.${sql.identifier(held)} = ${sql.identifier(target)}.${sql.identifier(names)}`
    ),
    sql` AND `
  )

/** A record of a kept table, hers left out, links to the row of `to` a statement reads. */
const linkedByKept = (kept: readonly StoredKept[], to: StoredKept, userId: string): SQL => {
  const conditions = kept.flatMap(({ table, relation, authors }) =>
    table.kept.links
      .filter((link) => link.to === to.table.name)
      .map((link) => {
        const notHers = authors.map(
          (author) =>
            sql` AND COALESCE(${sql.identifier('linking')}.${sql.identifier(author)}, '') <> ${userId}`
        )
        return sql`EXISTS (SELECT 1 FROM ${sql.identifier(relation)} AS ${sql.identifier('linking')}
          WHERE ${joins(link, 'linking', to.relation)}${sql.join(notHers, sql``)})`
      })
  )
  return conditions.length === 0 ? sql`1 = 0` : sql`(${sql.join(conditions, sql` OR `)})`
}

/** Hold what the records already held link to, then what those link to, until nothing new is. */
const holdLinked = async (
  on: TransactionOn,
  userId: string,
  kept: readonly StoredKept[],
  held: RecordSet
): Promise<RecordSet> => {
  const found = await inTurn(kept, async (table) => {
    const ids = await unname(on, userId, table, linkedByKept(kept, table, userId))
    return { relation: table.relation, ids: ids ?? [] }
  })
  const fresh = found.filter(({ relation, ids }) => ids.some((id) => !held.get(relation)?.has(id)))
  if (fresh.length === 0) return held
  const next = fresh.reduce((all, { relation, ids }) => merged(all, relation, ids), held)
  return holdLinked(on, userId, kept, next)
}

/**
 * Take her name off every record of hers the law still keeps, so nothing after
 * it reads one as hers. Answers the records, which named her until now: what
 * the engine kept of them elsewhere (runs, deliveries) is scrubbed as for any
 * other record losing her name. A table keyed by several fields answers no ids.
 */
export const holdRecordsKeptByLaw = async (
  on: TransactionOn,
  userId: string,
  tables: readonly PurgeTableAuthorship[]
): Promise<RecordSet> => {
  const kept = await storedKept(on, tables)
  const within = await inTurn(kept, async (table) => ({
    relation: table.relation,
    ids: await unname(on, userId, table, isStillKept(on.dialect, table.table.kept.plan)),
  }))
  const held = within.reduce<RecordSet>(
    (all, { relation, ids }) => (ids === undefined ? all : merged(all, relation, ids)),
    new Map()
  )
  return kept.length === 0 ? held : holdLinked(on, userId, kept, held)
}

/** Empty the links the kept records hold to the rows of `target` that `where` selects. */
const emptyLinksTo = async (
  { tx, dialect }: TransactionOn,
  tables: readonly PurgeTableAuthorship[],
  target: string,
  where: SQL
): Promise<void> => {
  const links = tables
    .filter(isKept)
    .flatMap(({ kept }) => kept.links)
    .filter(({ to, emptied }) => sanitizeTableName(to) === target && emptied.length > 0)
  await inTurn(links, (link) => {
    const relation = sanitizeTableName(link.from)
    const emptied = link.emptied.map((column) => sql`${sql.identifier(column)} = NULL`)
    return executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${sql.identifier(relation)} SET ${sql.join(emptied, sql`, `)}
          WHERE EXISTS (SELECT 1 FROM ${sql.identifier(target)} AS ${sql.identifier('gone')}
            WHERE ${joins(link, relation, 'gone')} AND ${where})`
    )
  })
}

const idAmong = (ids: readonly string[]): SQL =>
  sql`CAST(${sql.identifier('gone')}.${sql.identifier('id')} AS TEXT) IN (${inList(ids)})`

/**
 * Let go of what is about to be deleted: the records of `tableName` that `rows`
 * selects, and every one the database deletes with them. A record of a kept
 * table is never let go of: one a kept record links to stays with it.
 */
export const releaseKeptLinksTo = async (
  on: TransactionOn,
  tables: readonly PurgeTableAuthorship[],
  tableName: string,
  rows: Exclude<RemovedRows, { readonly all: true }>
): Promise<void> => {
  const linked = new Set(
    tables.filter(isKept).flatMap(({ kept }) => kept.links.map(({ to }) => to))
  )
  const released = new Set(
    tables
      .filter((table) => !isKept(table) && linked.has(table.name))
      .map(({ name }) => sanitizeTableName(name))
  )
  if (released.size === 0) return
  const release = async (target: string, wheres: readonly SQL[]): Promise<void> => {
    if (!released.has(target)) return
    await inTurn(wheres, (where) => emptyLinksTo(on, tables, target, where))
  }
  const deeper = await readCascadeClosure(on, tableName, rows)
  await release(
    sanitizeTableName(tableName),
    'ids' in rows
      ? chunksOf(rows.ids.map(String)).map(idAmong)
      : rows.holding.columns.map(
          (column) =>
            sql`${sql.identifier('gone')}.${sql.identifier(column)} = ${rows.holding.value}`
        )
  )
  await inTurn([...deeper], ([target, ids]) => release(target, chunksOf([...ids]).map(idAmong)))
}

/** {@link releaseKeptLinksTo} for the records of hers the sweep is about to delete. */
export const releaseKeptLinksToHers = async (
  on: TransactionOn,
  userId: string,
  tables: readonly PurgeTableAuthorship[]
): Promise<void> => {
  if (!tables.some(isKept)) return
  await inTurn(tables, async (table) => {
    const relation = sanitizeTableName(table.name)
    const found = await getExistingColumnNames(
      on.dialect.kind,
      on.tx,
      relation,
      deletingColumnsOf(table)
    )
    const columns = deletingColumnsOf(table).filter((column) => found.has(column))
    if (columns.length === 0) return
    await releaseKeptLinksTo(on, tables, table.name, { holding: { columns, value: userId } })
  })
}

/** The records `ids` of `tableName` the law keeps, for a step finding records by their id. */
export const keptAmong = async (
  on: TransactionOn,
  userId: string,
  tables: readonly PurgeTableAuthorship[],
  { tableName, ids }: { readonly tableName: string; readonly ids: readonly string[] }
): Promise<ReadonlySet<string>> => {
  const kept = await storedKept(on, tables)
  const asked = kept.find(({ table }) => table.name === tableName)
  if (asked === undefined) return new Set()
  const { tx, dialect } = on
  const stays = sql`(${isStillKept(dialect, asked.table.kept.plan)} OR ${linkedByKept(kept, asked, userId)})`
  const rows = await inTurn(chunksOf(ids), (chunk) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT CAST(id AS TEXT) AS id FROM ${sql.identifier(asked.relation)}
          WHERE CAST(id AS TEXT) IN (${inList(chunk)}) AND ${stays}`
    )
  )
  return new Set(rows.flat().map((row) => String(row['id'])))
}
