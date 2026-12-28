/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { CONSTRAINT_MESSAGES } from '@/domain/errors/driver-failure'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import {
  DatabaseError,
  ForeignKeyViolationError,
  ValidationError,
  type PortableTx,
} from '@/infrastructure/database'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { isFileNamedInField } from '../query-helpers/file-reference-helpers'
import { andOwned, ownedOrNobodys } from '../statement/owned-rows'
import type { TenantDialect } from '../statement/tenant-relation'
import type { HeldReference } from '@/application/ports/repositories/tables/record-write-references'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** How many ids one confirming read names, far below both engines' parameter ceilings. */
const CONFIRM_CHUNK = 500

/** The transaction rows are held in. */
interface HoldingTransaction {
  readonly tx: Readonly<PortableTx>
  readonly dialect: Dialect
}

/** The transaction the write runs in, limited to what its caller reaches. */
interface WriteTransaction {
  readonly tx: Readonly<PortableTx>
  readonly dialect: TenantDialect
}

/** The rows a kind of reference names: their table, the column that names them, and which of them count. */
interface ReferenceTarget {
  readonly rows: Readonly<SQL>
  readonly id: Readonly<ReturnType<typeof sql.identifier>>
  readonly among?: SQL | undefined
}

const accountsOf = (dialect: Dialect): ReferenceTarget => ({
  rows: dialect.sql.authTableRef('user'),
  id: sql.identifier('id'),
})

const storedFilesOf = (dialect: Dialect): ReferenceTarget => ({
  rows: dialect.sql.systemTableRef('file_storage_metadata'),
  id: sql.identifier('key'),
})

/** The rows among which the write's references of one kind must be: no file of another organisation. */
const targetOf = (dialect: TenantDialect, names: HeldReference['names']): ReferenceTarget =>
  names === 'account'
    ? accountsOf(dialect)
    : {
        ...storedFilesOf(dialect),
        among: ownedOrNobodys(dialect, sql.identifier(ORGANIZATION_COLUMN)),
      }

/** The ids among `ids` whose row exists, each held until the transaction ends. */
const confirmedChunk = async (
  { tx, dialect }: HoldingTransaction,
  target: ReferenceTarget,
  ids: readonly string[]
): Promise<readonly string[]> => {
  const list = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )
  // PostgreSQL: the key-share lock a foreign key takes on the row it
  // references. An erasure holds the account for its delete before it writes
  // any record, and a removal holds the file before it asks who names it, so
  // each waits for this write to commit (and then sees what it stored), and a
  // write that comes after finds no row. SQLite has one writer, so the read
  // inside the write transaction is already serialised with both.
  const lock = dialect.sql.singleWriter ? sql`` : sql` FOR KEY SHARE`
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT ${target.id} AS id FROM ${target.rows} WHERE ${target.id} IN (${list})${andOwned(target.among)} ORDER BY ${target.id}${lock}`
  )
  return rows.map((row) => String(row['id']))
}

/** Every id of one kind the write names that has a row, asked once per list of ids. */
const confirmedOf = (
  on: WriteTransaction,
  names: HeldReference['names'],
  references: readonly HeldReference[]
): Promise<ReadonlySet<string>> => {
  const named = references.filter((reference) => reference.names === names)
  return confirmedIds(
    on,
    targetOf(on.dialect, names),
    named.flatMap((reference) => reference.ids)
  )
}

/** Hold the accounts `ids` names until the transaction ends; answers which are there. */
export const holdNamedAccounts = (
  on: HoldingTransaction,
  ids: readonly string[]
): Promise<ReadonlySet<string>> => confirmedIds(on, accountsOf(on.dialect), ids)

/** Hold the files of `keys` that are stored until the transaction ends; answers which are. */
export const holdFiles = (
  on: HoldingTransaction,
  keys: readonly string[]
): Promise<ReadonlySet<string>> => confirmedIds(on, storedFilesOf(on.dialect), keys)

/** The ids among `named` that have a row, each held, asked once per list of ids. */
const confirmedIds = async (
  on: HoldingTransaction,
  target: ReferenceTarget,
  named: readonly string[]
): Promise<ReadonlySet<string>> => {
  const ids = [...new Set(named)].toSorted()
  const chunks = Array.from({ length: Math.ceil(ids.length / CONFIRM_CHUNK) }, (_, i) =>
    ids.slice(i * CONFIRM_CHUNK, (i + 1) * CONFIRM_CHUNK)
  )
  return chunks.reduce<Promise<ReadonlySet<string>>>(
    async (previous, chunk) =>
      new Set([...(await previous), ...(await confirmedChunk(on, target, chunk))]),
    Promise.resolve(new Set())
  )
}

/**
 * Whether the write may name `id` all the same: a file with no row that a
 * record of the table already names in that field. A row stored before the
 * file went keeps its value, and sending it back names nothing new.
 */
const isHeldAlready = (
  { tx, dialect }: WriteTransaction,
  table: string,
  { names, field }: HeldReference,
  id: string
): Promise<boolean> =>
  names === 'file'
    ? isFileNamedInField({ client: tx, dialect }, { table, column: field }, id)
    : Promise.resolve(false)

/**
 * Confirm, inside the write's own transaction, that every account and every
 * file the write names still exists, and hold them until the write commits. A
 * file filed under another organisation is one that does not exist. The first field naming a missing one fails the write with the error a
 * missing one-person reference gets; nothing of it is kept.
 *
 * The write's own author is held before this, as the transaction's first
 * statement (`holdAuthor`). An erasure takes the account, then the records,
 * then the files. Were the file held alone, her erasure would pass her records,
 * wait here for the file, and miss the record this write is about to store.
 */
export async function confirmReferences(
  on: WriteTransaction,
  table: string,
  references: readonly HeldReference[] | undefined
): Promise<void> {
  if (references === undefined || references.length === 0) return
  // The accounts first, on every write: two writes naming both never cross.
  const accounts = await confirmedOf(on, 'account', references)
  const files = await confirmedOf(on, 'file', references)
  for (const reference of references) {
    const found = reference.names === 'account' ? accounts : files
    for (const id of reference.ids.filter((each) => !found.has(each))) {
      if (await isHeldAlready(on, table, reference, id)) continue
      const { field } = reference
      throw new ForeignKeyViolationError(`referenced ${field} does not exist`, field)
    }
  }
}

/**
 * {@link confirmReferences} for a batch, which answers a missing reference as
 * every batch does: the whole batch refused, nothing written.
 */
export const confirmBatchReferences = (
  on: WriteTransaction,
  table: string,
  references: readonly HeldReference[] | undefined
): Effect.Effect<void, DatabaseError | ValidationError> =>
  Effect.tryPromise({
    try: () => confirmReferences(on, table, references),
    catch: (error) =>
      error instanceof ForeignKeyViolationError
        ? new ValidationError(CONSTRAINT_MESSAGES['foreign-key'], [])
        : new DatabaseError('Failed to confirm what a batch names', error),
  })
