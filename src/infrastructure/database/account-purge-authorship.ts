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
import {
  fileNamingColumnsOf,
  type FileNamingColumns,
} from '@/domain/models/app/tables/file-naming-columns-service'
import { keptRecordsOf, type KeptRecords } from '@/domain/models/app/tables/kept-records-service'
import { userListFieldNames } from '@/domain/models/app/tables/user-list-field-service'
import { forgetCascadedActivityValues } from '@/infrastructure/database/record-activity-values-sql'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { AUTHORSHIP_FIELDS } from '@/infrastructure/database/table-queries/mutation-helpers/authorship-helpers'
import { deleteHerRows, type AuthoredRows } from './account-purge-authored-rows'
import { forgetErasedRecords } from './account-purge-erased-records'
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
import { getExistingColumnNames, physicalRelationOn } from './sql/dialect-introspection'
import type { TransactionOn } from './drizzle/layer'
import type { RecordSet } from '@/infrastructure/database/record-cascade-closure-sql'

/**
 * The app tables' side of the erasure: which columns of a config-declared table
 * name the erased user, and the sweep that deletes or sheds by them.
 */

/**
 * The authorship stamps that record an act performed ON a record rather than
 * authorship OF it — and which are therefore SHED rather than swept.
 *
 * `created_by` is handled separately: a record the user authored is their
 * content and is deleted, unless it belongs to an organisation
 * (`account-purge-organization-records.ts`) or the law still keeps it
 * (`account-purge-legal-keep.ts`). `updated_by` and `deleted_by` stamp
 * somebody else's record, since hers have already gone: deleting it because she
 * once edited it would destroy another author's work. So the identifier goes
 * and the record stays, as for a comment she moderated.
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
 * The literal names are not a contract: `{ name: 'author', type: 'created-by' }`
 * is a valid field and generates a column called `author`, with no `created_by`
 * beside it. Matching the literal alone would delete ZERO rows of such a table
 * (`src/templates/order-management` has a `requested_by`), silently. So
 * resolution is by FIELD TYPE, via the `authorship-fields` helpers the WRITE
 * path uses.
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
  /** The table's id in the config: a comment on one of its records may name it so. */
  readonly id?: number | string | undefined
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
  /** The columns whose cells name stored files. */
  readonly files?: FileNamingColumns
  /** Whether its records belong to organisations, so none goes for having been filed by her. */
  readonly staysWithOrganization?: true
  /** Set where the law keeps its records for some years: hers stay until then (`account-purge-legal-keep.ts`). */
  readonly kept?: KeptRecords | undefined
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
interface ProbedAuthorship extends AuthoredRows {
  readonly shed: readonly string[]
  readonly lists: readonly string[]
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
  id: tables?.find((table) => table.name === tableName)?.id,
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
  files: fileNamingColumnsOf(tables?.find((table) => table.name === tableName)?.fields),
  kept: keptRecordsOf(tables, tableName),
})

/**
 * Map each app table to whichever authorship columns it actually carries.
 * Tables with none cannot reference the user through authorship at all.
 *
 * One introspection pass answers for all three columns, because the sweep needs
 * a different verdict per column on the same table (delete on `created_by`, shed
 * on the other two) and probing three times would triple the round trips.
 *
 * The columns are those of the relation holding the rows, so a computed field
 * that happens to carry an authorship name is never taken for a stamp.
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
      const physical = await physicalRelationOn(dialect.kind, tx, table.name)
      const existing = await getExistingColumnNames(dialect.kind, tx, physical, candidates)
      return [
        table.name,
        {
          physical,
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
 * emptied first. What the engine kept beside the records goes with them, the
 * comments on them included, whoever wrote those ({@link forgetErasedRecords}).
 *
 * @param tx - the open erasure transaction.
 * @param userId - the user being erased.
 * @param appTables - app tables to scan for authorship columns.
 * @param appId - the app's name, keying the delete of her records' AI-field statuses.
 * @returns the storage keys of the files of those comments, for after the commit.
 */
export async function sweepAppTableAuthorship(
  { tx, dialect }: TransactionOn,
  userId: string,
  appTables: readonly PurgeTableAuthorship[],
  appId: string
): Promise<readonly string[]> {
  let commentFiles: readonly string[] = []
  const authorshipTables = await authorshipColumnsByTable({ tx, dialect }, appTables)

  for (const names of sweepGroupsOf(authorshipTables, appTables)) {
    const group = names.flatMap((name) => {
      const columns = authorshipTables.get(name)
      return columns === undefined ? [] : [[name, columns] as const]
    })
    // The records the database deletes with hers are read while they still exist.
    const cascades = new Map<string, RecordSet>()
    for (const [tableName, { createdBy }] of group) {
      const holding = { columns: createdBy, value: userId }
      const reached = await forgetCascadedActivityValues(tx, dialect, tableName, { holding })
      cascades.set(tableName, reached)
    }
    const erased = await deleteHerRows({ tx, dialect }, userId, group)
    // Her records are gone for good, so what was kept beside them goes in the same transaction.
    const scope = { appId, tables: appTables, cascades }
    commentFiles = [...commentFiles, ...(await forgetErasedRecords({ tx, dialect }, scope, erased))]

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
  return commentFiles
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
