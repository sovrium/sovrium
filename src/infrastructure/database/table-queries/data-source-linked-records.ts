/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  DataSourceDatabaseError,
  type DataSourceRepository,
} from '@/application/ports/repositories/tables/data-source-repository'
import {
  readManyToMany,
  readManyToManyHolders,
  readOneToMany,
} from '@/infrastructure/database/table-queries'
import {
  takesTransaction,
  workOutFormulas,
} from '@/infrastructure/database/table-queries/mutation-helpers/formulas-worked-out'
import { holdRecords } from '@/infrastructure/database/table-queries/mutation-helpers/rule-judgement'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type {
  TenantDialect,
  UnboundedMember,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { Context } from 'effect'

/** The members of `DataSourceRepository` about the records linked to those at hand. */

/** The repository's service shape. */
type DataSourceService = Context.Service.Shape<typeof DataSourceRepository>

/** One member of it, over the client and the caller's dialect. */
type ReadMember<K extends keyof DataSourceService> = (
  db: PortableDb,
  dialect: TenantDialect
) => UnboundedMember<DataSourceService[K]>

/** The many-to-many links of one record. This member and the two below read through the link readers. */
export const fetchManyToManyLinks: ReadMember<'fetchManyToManyLinks'> =
  (db, dialect) => (tableName, recordId, fields) =>
    readManyToMany(
      { client: db, dialect },
      { sourceTable: tableName, sourceIds: [recordId], fields }
    ).pipe(
      Effect.map((byRecord) => byRecord[recordId] ?? {}),
      Effect.mapError((error) => new DataSourceDatabaseError({ cause: error }))
    )

/** The records holding a many-to-many link, read by the link reader. */
export const fetchManyToManyHolders: ReadMember<'fetchManyToManyHolders'> =
  (db, dialect) => (input) =>
    readManyToManyHolders({ client: db, dialect }, input).pipe(
      Effect.mapError((error) => new DataSourceDatabaseError({ cause: error }))
    )

/** The records a rule reads beside the one written, held until the enclosing transaction ends. */
export const heldRecords: ReadMember<'holdRecords'> = (db, dialect) => (input) =>
  Effect.tryPromise({
    try: () => holdRecords({ tx: db, dialect }, input.tables, input.tableName, input.ids),
    catch: (cause) => new DataSourceDatabaseError({ cause }),
  })

const readFailed = (cause: unknown) => new DataSourceDatabaseError({ cause })

/** The formulas a rule reads, worked out on rows not stored yet, in a transaction where that takes one. */
export const workedOutFormulas: ReadMember<'workOutFormulas'> = (db, dialect) => (ask) => {
  if (takesTransaction(dialect, ask)) {
    return withPromiseTransaction(db, (tx) => workOutFormulas({ tx, dialect }, ask), readFailed)
  }
  return Effect.tryPromise({
    try: () => workOutFormulas({ tx: db, dialect }, ask),
    catch: readFailed,
  })
}

/** The one-to-many links of records, read by the link reader. */
export const fetchOneToManyLinks: ReadMember<'fetchOneToManyLinks'> = (db, dialect) => (input) =>
  readOneToMany({ client: db, dialect }, input).pipe(
    Effect.mapError((error) => new DataSourceDatabaseError({ cause: error }))
  )
