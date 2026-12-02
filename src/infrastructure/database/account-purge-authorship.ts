/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  createdByFieldNames,
  deletedByFieldNames,
  updatedByFieldNames,
} from '@/domain/models/app/tables/authorship-fields'
import { userListFieldNames } from '@/domain/models/app/tables/user-list-field-service'
import { forgetAiComputeStatuses } from '@/infrastructure/database/ai-compute-status-sql'
import { forgetBookingLinks } from '@/infrastructure/database/booking-link-memory-sql'
import {
  forgetCascadedActivityValues,
  forgetRecordActivityValues,
} from '@/infrastructure/database/record-activity-values-sql'
import { forgetRecordTranslations } from '@/infrastructure/database/record-translation-memory-sql'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { AUTHORSHIP_FIELDS } from '@/infrastructure/database/table-queries/mutation-helpers/authorship-helpers'
import { deletionPlanOf, storedLinksOf, type StoredLink } from './account-purge-link-order'
import { requiredUserFieldNames } from './account-purge-required-persons'
import {
  cascadingChildren,
  userFieldNames,
  type CascadingChild,
  type ErasureReachTable,
} from './account-purge-runs'
import { signatureFieldNames } from './account-purge-signatures'
import { removeFromUserLists } from './account-purge-user-lists'
import { getExistingColumnNames } from './sql/dialect-introspection'
import type { TransactionOn } from './drizzle/layer'

/**
 * The app tables' side of the erasure: which columns of a config-declared table
 * name the erased user, and the sweep that deletes or sheds by them.
 */

/**
 * The authorship stamps that record an act performed ON a record rather than
 * authorship OF it — and which are therefore SHED rather than swept.
 *
 * `created_by` is the opposite case and is handled separately: a record the user
 * authored is their content, so the record itself is deleted. `updated_by` and
 * `deleted_by` stamp somebody else's record — by construction, since a record
 * the erased user authored has already been removed by the `created_by` step. To
 * delete a record because the erased user once edited it would destroy another
 * author's work in the name of the editor's privacy, which is over-deletion, not
 * erasure. So the identifier goes and the record stays, exactly as the
 * `ON DELETE SET NULL` on `record_comments.moderated_by` already decides for
 * moderating another user's comment.
 *
 * Both columns are nullable bare `TEXT` — the foreign key that would have
 * carried a referential action is not generated — so nothing cascades and
 * nothing names them but the shed candidates.
 *
 * These are the LITERAL spellings only. A `updated-by` / `deleted-by` field can
 * be declared under any name, so {@link resolvePurgeTableAuthorship} unions this
 * list with the names resolved from the table's field TYPES. The literals are
 * kept rather than replaced because engine-generated tables (`auth.scopeTables`)
 * carry a literal `updated_by` with no declared field to resolve from.
 */
const SHED_AUTHORSHIP_FIELDS = [AUTHORSHIP_FIELDS.UPDATED_BY, AUTHORSHIP_FIELDS.DELETED_BY] as const

/**
 * One app table's authorship columns, RESOLVED FROM THE CONFIG rather than
 * assumed from the literal column names.
 *
 * The literal names are not a contract. `CreatedByFieldSchema` puts no
 * constraint on `name`, so `{ name: 'author', type: 'created-by' }` is a valid
 * table field and generates a column called `author`; nothing auto-creates a
 * `created_by` alongside it. Matching `created_by` by literal name would delete
 * ZERO app-table rows, silently, for a config that never uses that spelling —
 * `src/templates/retool` (a `requested_by` column) is exactly this shape —
 * behind an HTTP 200 and a truthful-looking `purgedCount: 1`.
 *
 * Resolution is by FIELD TYPE, via the same `authorship-fields` helpers the
 * WRITE path uses. A type-driven write path beside a name-driven erasure path
 * is what makes such a gap invisible: records stamped into `author` correctly
 * and then never swept.
 *
 * The literal names stay in the candidate set alongside the resolved ones —
 * `auth.scopeTables` and other engine-generated tables carry a literal
 * `created_by` with no declared field to resolve from, so dropping the literals
 * would trade one blind spot for another. Every candidate is introspected
 * before use, so extra ones cost nothing but a wider `IN (...)` list.
 */
export interface PurgeTableAuthorship {
  /** The table name. */
  readonly name: string
  /** Columns whose match means "the user AUTHORED this row" — the row is deleted. */
  readonly createdByColumns: readonly string[]
  /** Columns whose match means "the user ACTED ON this row" — the stamp is shed. */
  readonly shedColumns: readonly string[]
  /** The `user` fields: a person named on somebody else's row (`ON DELETE SET NULL`). */
  readonly userColumns?: readonly string[]
  /** The `user` fields that cannot hold empty: the row cannot exist without her, so it goes. */
  readonly requiredUserColumns?: readonly string[]
  /** The `user` fields holding several people: her id is taken out of each list. */
  readonly userListColumns?: readonly string[]
  /** The tables whose rows the config deletes with this table's. */
  readonly cascadedBy?: readonly CascadingChild[]
  /** The `signature` fields: her name and image are stripped from the ones she gave. */
  readonly signatureColumns?: readonly string[]
  /** The relationship columns this table stores, and the tables they point at. */
  readonly links?: readonly StoredLink[]
}

/**
 * The columns whose match makes a row HERS: her authorship, and a `user` field she
 * cannot be removed from naming her. The one definition both the erasure (which
 * deletes these rows) and the export (which lists them) read, so they cannot diverge.
 */
export const deletingColumnsOf = (table: PurgeTableAuthorship): readonly string[] => [
  ...new Set([...table.createdByColumns, ...(table.requiredUserColumns ?? [])]),
]

/** The app tables as the run scrub reads them: what names her, and what goes with her rows. */
export const erasureReach = (
  appTables: readonly PurgeTableAuthorship[]
): readonly ErasureReachTable[] =>
  appTables.map((table) => ({
    name: table.name,
    createdByColumns: deletingColumnsOf(table),
    namingColumns: [...table.shedColumns, ...(table.userColumns ?? [])],
    listColumns: table.userListColumns ?? [],
    cascadedBy: table.cascadedBy ?? [],
  }))

/** {@link PurgeTableAuthorship} narrowed to the columns that actually exist. */
interface ProbedAuthorship {
  readonly createdBy: readonly string[]
  readonly shed: readonly string[]
  readonly lists: readonly string[]
  /** Whether rows are addressed by an `id` column (a composite key has none, and no AI field). */
  readonly hasId: boolean
  /** The relationship columns the table stores. */
  readonly links: readonly string[]
}

/**
 * Resolve one app table's authorship columns from its declared field types.
 *
 * Exported so the presentation-layer purge trigger builds the same shape the
 * sweep consumes, instead of passing bare table names and letting the
 * infrastructure guess at the column spelling.
 */
export const resolvePurgeTableAuthorship = (
  tables: Parameters<typeof createdByFieldNames>[0],
  tableName: string
): PurgeTableAuthorship => ({
  name: tableName,
  createdByColumns: [
    ...new Set([AUTHORSHIP_FIELDS.CREATED_BY, ...createdByFieldNames(tables, tableName)]),
  ],
  shedColumns: [
    ...new Set([
      ...SHED_AUTHORSHIP_FIELDS,
      ...updatedByFieldNames(tables, tableName),
      ...deletedByFieldNames(tables, tableName),
    ]),
  ],
  userColumns: userFieldNames(tables, tableName),
  requiredUserColumns: requiredUserFieldNames(tables, tableName),
  userListColumns: userListFieldNames(tables?.find((table) => table.name === tableName)?.fields),
  cascadedBy: cascadingChildren(tables, tableName),
  signatureColumns: signatureFieldNames(tables, tableName),
  links: storedLinksOf(tables?.find((table) => table.name === tableName)?.fields ?? []),
})

/**
 * Map each app table to whichever authorship columns it actually carries.
 * Tables with none cannot reference the user through authorship at all.
 *
 * One introspection pass answers for all three columns, because the sweep needs
 * a different verdict per column on the same table (delete on `created_by`, shed
 * on the other two) and probing three times would triple the round trips.
 *
 * Dialect-aware introspection: `getExistingColumnNames` queries
 * `information_schema` on Postgres and `pragma_table_info` on SQLite.
 */
async function authorshipColumnsByTable(
  { tx, dialect }: TransactionOn,
  appTables: readonly PurgeTableAuthorship[]
): Promise<ReadonlyMap<string, ProbedAuthorship>> {
  if (appTables.length === 0) return new Map()

  const sanitized = appTables
    .map((table) => ({ ...table, name: sanitizeTableName(table.name) }))
    .filter((table) => table.name.length > 0)
  if (sanitized.length === 0) return new Map()

  const probed = await Promise.all(
    sanitized.map(async (table) => {
      const lists = table.userListColumns ?? []
      const links = (table.links ?? []).map((link) => link.column)
      const deleting = deletingColumnsOf(table)
      const candidates = [...new Set(['id', ...deleting, ...table.shedColumns, ...lists, ...links])]
      const existing = await getExistingColumnNames(dialect.kind, tx, table.name, candidates)
      return [
        table.name,
        {
          createdBy: deleting.filter((column) => existing.has(column)),
          shed: table.shedColumns.filter((column) => existing.has(column)),
          lists: lists.filter((column) => existing.has(column)),
          hasId: existing.has('id'),
          links: links.filter((column) => existing.has(column)),
        },
      ] as const
    })
  )
  return new Map(
    probed.filter(
      ([, columns]) =>
        columns.createdBy.length > 0 || columns.shed.length > 0 || columns.lists.length > 0
    )
  )
}

/**
 * The authorship tables in the groups her rows are deleted in: a table linking
 * to another before the table it links to, and the tables of a cycle of links
 * together (`account-purge-link-order.ts`).
 */
const sweepGroupsOf = (
  authorshipTables: ReadonlyMap<string, ProbedAuthorship>,
  appTables: readonly PurgeTableAuthorship[]
): ReadonlyArray<readonly string[]> => {
  const linked = appTables.map((table) => ({
    name: sanitizeTableName(table.name),
    links: (table.links ?? []).map((link) => ({
      column: link.column,
      table: sanitizeTableName(link.table),
    })),
  }))
  return deletionPlanOf(linked.filter((table) => authorshipTables.has(table.name))).groups
}

/** The ids of her rows one table lost, to forget their AI-field statuses. */
type Erased = ReadonlyArray<{ readonly table: string; readonly ids: readonly unknown[] }>

/** Delete her authored rows of one table, a statement per authorship column. */
async function deleteAuthored(
  { tx, dialect }: TransactionOn,
  userId: string,
  tableName: string,
  columns: ProbedAuthorship
): Promise<Erased> {
  return columns.createdBy.reduce<Promise<Erased>>(async (previous, column) => {
    const done = await previous
    const returning = columns.hasId ? sql` RETURNING id` : sql``
    const rows = await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${sql.identifier(tableName)} WHERE ${sql.identifier(column)} = ${userId}${returning}`
    )
    return [...done, { table: tableName, ids: columns.hasId ? rows.map((row) => row['id']) : [] }]
  }, Promise.resolve([]))
}

/**
 * Delete her authored rows of the tables of a cycle of links together, so no
 * link is emptied first (a required one cannot be) and the links are checked
 * once every row is gone. On PostgreSQL one statement deletes them all, and
 * its links are checked at its end. On SQLite the transaction checks its links
 * at commit from here on: switching that back off mid-transaction would drop
 * the checks still owed, so it stays on until the erasure commits or rolls
 * back. Either way a row of hers another person's row still requires makes
 * the whole erasure fail, and nothing is kept of it.
 */
async function deleteAuthoredTogether(
  on: TransactionOn,
  userId: string,
  group: ReadonlyArray<readonly [string, ProbedAuthorship]>
): Promise<Erased> {
  const { tx, dialect } = on
  if (dialect.kind === 'sqlite') {
    await executeRawOn(dialect.kind, tx, sql`PRAGMA defer_foreign_keys = ON`)
    return group.reduce<Promise<Erased>>(
      async (previous, [tableName, columns]) => [
        ...(await previous),
        ...(await deleteAuthored(on, userId, tableName, columns)),
      ],
      Promise.resolve([])
    )
  }
  const deletes = group.flatMap(([tableName, columns]) =>
    columns.createdBy.map((column) => ({ tableName, column, hasId: columns.hasId }))
  )
  const ctes = sql.join(
    deletes.map(
      ({ tableName, column, hasId }, index) =>
        sql`${sql.identifier(`erased_${String(index)}`)} AS (DELETE FROM ${sql.identifier(tableName)} WHERE ${sql.identifier(column)} = ${userId} RETURNING ${hasId ? sql`id::text` : sql`NULL::text`} AS id)`
    ),
    sql`, `
  )
  const selects = sql.join(
    deletes.map(
      (_, index) =>
        sql`SELECT ${index}::int AS step, id FROM ${sql.identifier(`erased_${String(index)}`)}`
    ),
    sql` UNION ALL `
  )
  const rows = await executeRawOn(dialect.kind, tx, sql`WITH ${ctes} ${selects}`)
  return deletes.map(({ tableName, hasId }, index) => ({
    table: tableName,
    ids: hasId ? rows.filter((row) => Number(row['step']) === index).map((row) => row['id']) : [],
  }))
}

/**
 * Sweep the app tables' authorship columns, with a different verdict per column.
 *
 * `created_by` DELETES the record: it says the record IS the user's content. So
 * does a `user` field she cannot be removed from: the record cannot exist without her.
 * `updated_by` / `deleted_by` only NULL the stamp: they say the user acted ON a
 * record that — by construction, since the `created_by` pass has already run —
 * belongs to somebody else. See {@link SHED_AUTHORSHIP_FIELDS}.
 *
 * The delete runs first on each table so the shed only ever touches the
 * survivors, and each table is handled in full before the next so a table
 * carrying all three columns is never left half-swept. Tables are swept
 * children first: one whose rows link to another table's before that table,
 * so a row of hers linked from another row of hers is never refused as still
 * referenced; the tables of a cycle of links are deleted together, no link
 * emptied first. Her AI-field statuses are forgotten 500 record ids at a time.
 *
 * @param tx - the open erasure transaction.
 * @param userId - the user being erased.
 * @param appTables - app tables to scan for authorship columns.
 * @param appId - the app's name, keying the delete of her records' AI-field statuses.
 */
export async function sweepAppTableAuthorship(
  { tx, dialect }: TransactionOn,
  userId: string,
  appTables: readonly PurgeTableAuthorship[],
  appId: string
): Promise<void> {
  const authorshipTables = await authorshipColumnsByTable({ tx, dialect }, appTables)
  const configNames = new Map(appTables.map((table) => [sanitizeTableName(table.name), table.name]))

  for (const names of sweepGroupsOf(authorshipTables, appTables)) {
    const group = names.flatMap((name) => {
      const columns = authorshipTables.get(name)
      return columns === undefined ? [] : [[name, columns] as const]
    })
    // The records the database deletes with hers are read while they still exist.
    for (const [tableName, { createdBy }] of group) {
      const holding = { columns: createdBy, value: userId }
      await forgetCascadedActivityValues(tx, dialect, tableName, { holding })
    }
    const [single] = group
    const erased =
      group.length === 1 && single !== undefined
        ? await deleteAuthored({ tx, dialect }, userId, single[0], single[1])
        : await deleteAuthoredTogether({ tx, dialect }, userId, group)
    // Her records are gone for good, so their AI-field statuses and translation memory go in the same transaction.
    for (const { table, ids } of erased) {
      const tableName = configNames.get(table) ?? table
      await forgetAiComputeStatuses(tx, dialect, { appId, tableName }, ids)
      await forgetRecordTranslations(tx, dialect, { tableName }, ids)
      await forgetRecordActivityValues(tx, dialect, { tableName }, ids)
      await forgetBookingLinks(tx, dialect, { tableName }, ids)
    }

    for (const [tableName, columns] of group) {
      for (const column of columns.shed) {
        await executeRawOn(
          dialect.kind,
          tx,
          sql`UPDATE ${sql.identifier(tableName)} SET ${sql.identifier(column)} = NULL WHERE ${sql.identifier(column)} = ${userId}`
        )
      }
    }
  }
}

/**
 * Take the erased account out of every list of people, the others kept in
 * their order. Run AFTER the account row is deleted, as a one-person field's
 * `ON DELETE SET NULL` is: on PostgreSQL that delete waits for every write
 * still holding the account (its in-transaction confirmation), so this edit
 * reads each list such a write stored, and a later write finds no account.
 */
export async function removeFromEveryUserList(
  on: TransactionOn,
  userId: string,
  appTables: readonly PurgeTableAuthorship[]
): Promise<void> {
  const tables = await authorshipColumnsByTable(on, appTables)
  for (const [tableName, columns] of tables) {
    await removeFromUserLists(on, tableName, columns.lists, userId)
  }
}
