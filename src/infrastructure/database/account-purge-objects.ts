/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The storage half of an erasure: the catalog rows of the objects she uploaded,
 * deleted inside the transaction, and the objects a committed erasure leaves in
 * the blob store, removed after the commit (`account-purge-bytes.ts`;
 * `account-purge.ts` runs the rest).
 */

import { and, eq, inArray, notLike, sql, type SQL } from 'drizzle-orm'
import { Cause, Effect, Exit } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { AVATAR_BUCKET_NAME, avatarStorageKeyFromUrl } from '@/domain/models/app/auth/avatar-url'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { SIGNATURE_REQUEST_EVIDENCE_PREFIX } from '@/domain/models/app/signatures/signature-capture-service'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { logError } from '@/infrastructure/logging/logger'
import { closeUserConnections, SESSION_ENDED } from '@/infrastructure/realtime/connection-counter'
import { owesBytesOnRemoval } from '@/infrastructure/storage/owed-deletes'
import { storageServiceOn } from '@/infrastructure/storage/owed-deletes-retry'
import { oweByteDeletes } from '@/infrastructure/storage/owed-ledger'
import { storeErrorLabel } from '@/infrastructure/storage/storage-attempt'
import { configuredStore, owingStoreOf } from '@/infrastructure/storage/store-identity'
import { evictTransformCacheForKey } from '@/infrastructure/storage/transform-cache'
import { countStillOwed, removeErasedObjects } from './account-purge-bytes'
import { asEngineTransaction } from './engine-write'
import { fileKeysOfRow, fileNamingSelection } from './file-naming-cells'
import { isStillKept } from './legal-keep-sql'
import { executeRawOn } from './sql/dialect-execute'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import { withPromiseTransaction } from './transaction'
import type { PurgeTableAuthorship } from './account-purge-authorship'
import type { FileNamingTable } from '@/domain/models/app/tables/file-naming-columns-service'
import type { PortableTx } from '@/infrastructure/database'
import type { DatabaseService, TransactionOn } from '@/infrastructure/database/drizzle/layer'

/**
 * The user's stored `auth.user.image`, read BEFORE the erasure transaction runs.
 *
 * The purge deletes the row, so this value is unrecoverable afterwards. Since
 * every upload road records its uploader, the catalog names a NEW avatar as
 * hers like any other file (its key comes back from the census sweep); this
 * column remains the only handle on an avatar uploaded before it did, whose
 * catalog row carries no uploader.
 */
export async function readStoredAvatarImage(
  { client: db, dialect }: DatabaseService,
  userId: string
): Promise<string | null> {
  const rows = (await executeRawOn(
    dialect.kind,
    db,
    sql`SELECT image FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}`
  )) as readonly { image: string | null }[]
  return rows[0]?.image ?? null
}

/**
 * Delete the erased user's avatar object from the blob store.
 *
 * Runs AFTER the transaction commits, deliberately. Storage is not
 * transactional, so a delete issued inside the transaction would be permanent
 * even if the transaction then rolled back — erasing the file of an account
 * that still exists. Committing first means the worst case is the opposite and
 * far safer one: a row that is gone and an object that is not, which the log
 * line below makes findable.
 *
 * The transform-cache eviction is not housekeeping either. `serveFileDownload`
 * answers from a process-local LRU before it ever reaches storage, so any avatar
 * that has been fetched once would keep being served over HTTP after erasure —
 * retained personal data (Art. 17) that no amount of SQL would remove.
 *
 * A value the instance did not issue (a legacy external URL) names no local
 * object and is skipped.
 */
export async function removeErasedAvatarObject(
  database: DatabaseService,
  userId: string,
  image: string | null
): Promise<void> {
  const key = avatarStorageKeyFromUrl(image)
  if (key === undefined) return

  const program = Effect.gen(function* () {
    const storage = yield* StorageService
    // Bracket notation dodges a `drizzle/enforce-delete-with-where` false
    // positive on the storage port's `delete` — same workaround as `buckets.ts`.
    yield* storage['delete'](key, AVATAR_BUCKET_NAME)
  }).pipe(withinReach(NEUTRAL_REACH), Effect.provide(storageServiceOn(database)))

  const exit = await Effect.runPromiseExit(program)
  // The key is never logged: it carries the file's original name. A refusal
  // after the row went leaves the bytes owed, and the next sweep retries them.
  if (Exit.isFailure(exit)) {
    logError(
      `[account-purge] the avatar object of ${userId} was not deleted (${storeErrorLabel(Cause.squash(exit.cause))})`
    )
  }
  evictTransformCacheForKey(key)
}

/** A table whose records may name files, and which of its records are asked: all, unless `among` says. */
type AskedTable = FileNamingTable & { readonly among?: SQL }

/**
 * The keys, among the files `where` selects, that a record of `tables` names:
 * one statement for the files, then one per table naming any, within the
 * organisations they are filed under, those of `besides` left out.
 */
export async function filesRecordsName(
  { client: db, dialect }: DatabaseService,
  tables: readonly AskedTable[],
  where: SQL | undefined,
  besides?: readonly string[]
): Promise<ReadonlySet<string>> {
  const naming = tables.flatMap(({ name, files, among }) => {
    const selection = fileNamingSelection(files)
    return selection === undefined ? [] : [{ name, files, among, ...selection }]
  })
  if (naming.length === 0) return new Set()
  const catalog = fileStorageMetadataTable()
  const found = await db
    .select({ key: catalog.key, organizationId: catalog.organizationId })
    .from(catalog)
    .where(where)
  if (found.length === 0) return new Set()
  const organization = sql.identifier(ORGANIZATION_COLUMN)
  const filed = [...new Set(found.flatMap(({ organizationId }) => organizationId ?? []))]
  // A file sent before the app served organisations is filed under none: every record is read.
  const inTheirs = found.every(({ organizationId }) => organizationId !== null)
    ? sql` AND ${organization} IN (${inList(filed)})`
    : sql``
  const elsewhere =
    besides === undefined
      ? sql``
      : besides.length === 0
        ? sql` AND ${organization} IS NOT NULL`
        : sql` AND ${organization} NOT IN (${inList(besides)})`
  const keys = new Set(found.map(({ key }) => key))
  const named = await inTurn(naming, async ({ name, files, among, columns, holdsOne }) => {
    const rows = await executeRawOn(
      dialect.kind,
      db,
      sql`SELECT ${columns} FROM ${sql.identifier(sanitizeTableName(name))}
          WHERE ${holdsOne}${among === undefined ? sql`` : sql` AND ${among}`}${inTheirs}${elsewhere}`
    )
    return rows.flatMap((row) => fileKeysOfRow(files, row))
  })
  return new Set(named.flat().filter((key) => keys.has(key)))
}

/**
 * {@link filesRecordsName} over the records that stay when a person is erased,
 * with an organisation or for the law until their years are over, read once
 * those that go are gone.
 */
export const filesStayingRecordsName = (
  { tx, dialect }: TransactionOn,
  appTables: readonly PurgeTableAuthorship[],
  where: SQL | undefined
): Promise<ReadonlySet<string>> =>
  filesRecordsName(
    { client: tx, dialect },
    appTables.flatMap(({ name, files, staysWithOrganization, kept }) => {
      if (files === undefined) return []
      if (staysWithOrganization === true) return [{ name, files }]
      return kept === undefined ? [] : [{ name, files, among: isStillKept(dialect, kept.plan) }]
    }),
    where
  )

/**
 * Take her name off the files that staying records name
 * ({@link filesStayingRecordsName}), so the delete of what she uploaded
 * ({@link deleteCatalogRows}) leaves them.
 */
export async function leaveFilesToStayingRecords(
  on: TransactionOn,
  userId: string,
  appTables: readonly PurgeTableAuthorship[]
): Promise<void> {
  const files = fileStorageMetadataTable()
  const kept = await filesStayingRecordsName(on, appTables, eq(files.uploadedById, userId))
  await inTurn(chunksOf([...kept]), (chunk) =>
    on.tx
      .update(files)
      .set({ uploadedById: null })
      .where(inArray(files.key, [...chunk]))
  )
}

/**
 * Delete the catalog rows of every object the erased user uploaded, and answer
 * the keys of exactly the rows deleted (`DELETE … RETURNING key`, on both
 * dialects). Those keys are what the bytes are removed by after the commit
 * ({@link removeErasedObjects}): read anywhere else — before the transaction,
 * say — a file she uploaded in between would lose its row here and keep its
 * bytes, unreachable, after an Art. 17 erasure.
 *
 * A file a signing request holds as evidence is not hers alone to erase: it is
 * kept until the request's retention ends. Its row stays, and the FK clears her
 * id from it when her account goes. The mark of a signature she gave on a
 * record, which declares no retention, goes with her other files.
 */
export async function deleteCatalogRows(
  tx: Readonly<PortableTx>,
  userId: string
): Promise<readonly string[]> {
  const files = fileStorageMetadataTable()
  return deleteCatalogRowsWhere(
    tx,
    and(eq(files.uploadedById, userId), notLike(files.key, `${SIGNATURE_REQUEST_EVIDENCE_PREFIX}%`))
  )
}

/**
 * Delete the catalog rows `where` selects, owing the bytes kept outside the
 * database a delete in the same transaction, and answer the keys deleted —
 * the shared body of {@link deleteCatalogRows}, of the received-email
 * erasure, which finds its files by the keys its ledger recorded, and of the
 * comments of a record deleted for good (`record-comments-memory-sql.ts`).
 */
export async function deleteCatalogRowsWhere(
  tx: Readonly<PortableTx>,
  where: SQL | undefined
): Promise<readonly string[]> {
  const files = fileStorageMetadataTable()
  const rows = await tx.delete(files).where(where).returning({
    key: files.key,
    storageProvider: files.storageProvider,
    store: files.store,
    organizationId: files.organizationId,
  })
  // The bytes kept outside the database are owed a delete in this same
  // transaction, on the store that holds them, so a crash or a refusing store
  // after the commit never leaves them with nothing that will remove them
  // (`owed-deletes.ts`).
  const configured = configuredStore()
  const owing = rows
    .filter((row) => owesBytesOnRemoval(row.storageProvider))
    .map((row) => ({
      key: row.key,
      store: owingStoreOf(row.storageProvider, configured, row.store),
      organizationId: row.organizationId,
    }))
  // One write per store and organisation the files were of.
  const together = Map.groupBy(owing, (entry) =>
    JSON.stringify([entry.store, entry.organizationId])
  )
  for (const [first, ...more] of together.values()) {
    if (first === undefined) continue
    const keys = [first, ...more].map((entry) => entry.key)
    await oweByteDeletes(tx, first.store, keys, { organizationId: first.organizationId })
  }
  return rows.map((row) => row.key)
}

/**
 * The two edges of an erasure a test needs to hold: the transaction the rows
 * are deleted in, and the post-commit port that removes the bytes. Live, they
 * are the one transaction door (`withPromiseTransaction`, whose body's own
 * rejection — the last-admin rail's refusal among them — comes back verbatim)
 * and {@link removeErasedObjects}, both on the database the erasure runs on,
 * which the seams carry.
 */
export interface ErasureSeams {
  /** The database the erasure reads the account from and stores its catalog in. */
  readonly database: DatabaseService
  readonly inTransaction: <T>(body: (tx: Readonly<PortableTx>) => Promise<T>) => Promise<T>
  /** Delete the bytes of `keys` after the commit; what stays owed is read from the ledger. */
  readonly removeObjects: (userId: string, keys: readonly string[]) => Promise<unknown>
}

export const liveErasureSeams = (database: DatabaseService): ErasureSeams => ({
  database,
  // A frozen table never refuses an erasure: every approval lock passes, and a
  // request freezing a table keeps waiting through it.
  inTransaction: (body) =>
    Effect.runPromise(
      withPromiseTransaction(
        database.client,
        (tx) => asEngineTransaction(database.dialect.kind, tx, () => body(tx)),
        (cause) => cause
      )
    ),
  removeObjects: (userId, keys) => removeErasedObjects(database, userId, keys),
})

/**
 * What follows a committed erasure. The account's live realtime connections
 * are closed — an erased account reads nothing more, rather than until its
 * socket happens to drop — with the session-ended code, since its sessions
 * went with it (by cascade, so no session-delete hook saw them); then every
 * object she uploaded loses its bytes (`removeErasedObjects`), and the
 * avatar her profile pointed at is shed if the catalog did not already name it
 * as hers — post-commit, for the reason given on {@link removeErasedAvatarObject}.
 */
export async function settleCommittedErasure(
  userId: string,
  held: { readonly image: string | null; readonly objectKeys: readonly string[] },
  seams: ErasureSeams
): Promise<number> {
  closeUserConnections(userId, SESSION_ENDED)
  await seams.removeObjects(userId, held.objectKeys)
  const avatarKey = avatarStorageKeyFromUrl(held.image)
  // An avatar uploaded since uploaders are recorded is among `objectKeys` (the
  // keys of the catalog rows the transaction deleted), and its row is gone: a
  // second, catalog-bound delete would only log a false "survived". One stored
  // before carries no uploader and is still reached through the profile column
  // alone.
  const separateAvatar = avatarKey !== undefined && !held.objectKeys.includes(avatarKey)
  if (separateAvatar) await removeErasedAvatarObject(seams.database, userId, held.image)
  return countStillOwed(seams.database, [
    ...held.objectKeys,
    ...(separateAvatar ? [avatarKey] : []),
  ])
}
