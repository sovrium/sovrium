/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The engine rows of one organisation, deleted for good: those naming it, and
 * those filed under one of its records. Each batch is a transaction of its
 * own, so a large organisation never holds one lock for minutes and an erasure
 * stopped halfway is taken up where it stopped.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { forgetDerivedEntriesOf } from '../account-purge-derived-entries'
import { scrubRunsReading } from '../account-purge-runs'
import { asEngineTransaction } from '../engine-write'
import { inReadWriteTransaction } from '../read-write-sweep'
import { forgetRecordActivityValues } from '../record-activity-values-sql'
import { executeRawOn } from '../sql/dialect-execute'
import { getExistingColumnNames, systemTableExists } from '../sql/dialect-introspection'
import { chunksOf, inList, inTurn } from '../sql/statement-slices'
import {
  ORGANIZATION_ERASURE_BATCH,
  OWNED_ENGINE_TABLES,
  RECORD_ENGINE_TABLES,
} from './organization-erasure-coverage'
import { readersOf } from './organization-erasure-runs'
import type { DatabaseService, Dialect, TransactionOn } from '../drizzle/layer'
import type { OwnedEngineTable } from './organization-erasure-coverage'
import type { ErasedTable } from '@/domain/models/app/auth/organization-erasure-service'

/** Created only when a feature asks for them, so asked for before a statement names them. */
const OPTIONAL_TABLES: ReadonlySet<string> = new Set(['user_access', 'comment_read_state'])

const relationOf = (dialect: Dialect, { namespace, table }: OwnedEngineTable): Readonly<SQL> => {
  if (namespace === 'auth') return dialect.sql.authTableRef(table)
  if (namespace === 'system') return dialect.sql.systemTableRef(table)
  return sql`${sql.identifier(table)}`
}

const exists = async (
  { client, dialect }: DatabaseService,
  { namespace, table, column }: OwnedEngineTable
): Promise<boolean> => {
  if (namespace === 'public') {
    return (await getExistingColumnNames(dialect.kind, client, table, [column])).has(column)
  }
  return !OPTIONAL_TABLES.has(table) || systemTableExists(dialect.kind, client, table)
}

/** Delete one batch of the rows of `owned` naming the organisation; answers how many went. */
const deleteBatch = (
  database: DatabaseService,
  owned: OwnedEngineTable,
  organizationId: string
): Promise<number> =>
  inReadWriteTransaction(database, async (tx) => {
    const { dialect } = database
    const relation = relationOf(dialect, owned)
    // The physical address of a row: these tables share no key column.
    const address = sql.identifier(dialect.kind === 'sqlite' ? 'rowid' : 'ctid')
    const named = sql`${sql.identifier(owned.column)} = ${organizationId}`
    const gone = await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${relation} WHERE ${address} IN (
            SELECT ${address} FROM ${relation} WHERE ${named} LIMIT ${ORGANIZATION_ERASURE_BATCH}
          ) RETURNING 1 AS gone`
    )
    return gone.length
  })

const emptyTable = async (
  database: DatabaseService,
  owned: OwnedEngineTable,
  organizationId: string
): Promise<void> => {
  const gone = await deleteBatch(database, owned, organizationId)
  if (gone === ORGANIZATION_ERASURE_BATCH) await emptyTable(database, owned, organizationId)
}

/** Delete every engine row naming the organisation, one table after the other. */
export const eraseRowsNaming = async (
  database: DatabaseService,
  organizationId: string
): Promise<void> => {
  await inTurn(
    OWNED_ENGINE_TABLES.filter(({ step }) => step === 'rows'),
    async (owned) => {
      if (await exists(database, owned)) await emptyTable(database, owned, organizationId)
    }
  )
}

/**
 * {@link forgetRecordsOf} less the runs that read the records, which keep the
 * values they hold: for records that were nobody's own.
 */
export const forgetFiledUnder = async (
  { tx, dialect }: TransactionOn,
  table: ErasedTable,
  ids: readonly string[],
  app: { readonly name: string }
): Promise<void> => {
  const reached = new Map([[sanitizeTableName(table.name), new Set(ids)]])
  await inTurn(table.knownAs, (name) =>
    forgetRecordActivityValues(tx, dialect, { tableName: name }, ids)
  )
  await inTurn(RECORD_ENGINE_TABLES, async (filed) => {
    if (filed.optional === true && !(await systemTableExists(dialect.kind, tx, filed.table))) return
    await inTurn(chunksOf(ids), (chunk) =>
      executeRawOn(
        dialect.kind,
        tx,
        sql`DELETE FROM ${dialect.sql.systemTableRef(filed.table)}
            WHERE ${sql.identifier(filed.tableColumn)} IN (${inList(table.knownAs)})
              AND ${sql.identifier(filed.recordColumn)} IN (${inList(chunk)})`
      )
    )
  })
  await forgetDerivedEntriesOf({ tx, dialect }, reached, [table], app.name)
}

/**
 * Delete what the engine filed under the records `ids` of `table`, on the
 * transaction their own delete runs on: comments, history, read marks, shares,
 * notices, computed values and search text. A run of a job serving every
 * organisation that read one of them, or a total that may hold one of their
 * `owners`, loses the values it kept, and stays.
 */
export const forgetRecordsOf = async (
  { tx, dialect }: TransactionOn,
  table: ErasedTable,
  { ids, owners }: { readonly ids: readonly string[]; readonly owners: readonly string[] },
  app: { readonly name: string }
): Promise<void> => {
  if (ids.length === 0) return
  const reached = new Map([[sanitizeTableName(table.name), new Set(ids)]])
  await scrubRunsReading({ tx, dialect }, reached, readersOf(owners))
  await forgetFiledUnder({ tx, dialect }, table, ids, app)
}

/** `write`, as the engine's own: no approval lock refuses it and no trigger of the app fires. */
export const asErasure = <A>(
  database: DatabaseService,
  write: (on: TransactionOn) => Promise<A>
): Promise<A> =>
  inReadWriteTransaction(database, (tx) =>
    asEngineTransaction(database.dialect.kind, tx, () => write({ tx, dialect: database.dialect }))
  )
