/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the files of one organisation are kept, against the store the settings
 * in force reach. Asked before its files are deleted or exported: another
 * store finds nothing under their keys, which says nothing of the files.
 */

import { and, eq } from 'drizzle-orm'
import { hasSentClaim } from '@/infrastructure/storage/catalog-claim'
import { keepsBytesOutsideCatalog } from '@/infrastructure/storage/owed-deletes'
import { owedKeysOf } from '@/infrastructure/storage/owed-ledger'
import { releaseStaleHoldsIn } from '@/infrastructure/storage/replace-hold'
import { configuredStore, owingStoreOf } from '@/infrastructure/storage/store-identity'
import { removeErasedObjects } from '../account-purge-bytes'
import {
  fileStorageMetadataTable,
  owedObjectDeletesTable,
  replaceHoldsTable,
} from '../drizzle/dialect-schema'
import { inReadWriteTransaction } from '../read-write-sweep'
import type { DatabaseService } from '../drizzle/layer'

/** The stores a replacement of one of the organisation's files goes to, or was left halfway on. */
const storesOfReplacements = async (
  { client }: DatabaseService,
  organizationId: string
): Promise<readonly string[]> => {
  const holds = replaceHoldsTable()
  const held = await client
    .selectDistinct({ store: holds.store })
    .from(holds)
    .where(eq(holds.organizationId, organizationId))
  return held.map(({ store }) => store)
}

/**
 * The stores holding a file of the organisation, or a delete still owed for
 * one, that the settings in force do not reach. A file kept in the database is
 * always in reach. An erasure asks for those of its `replacements` too, whose
 * bytes it must be able to delete; an export reads the files as they stand,
 * and none of them is there.
 */
export const storesOutOfReachOf = async (
  database: DatabaseService,
  organizationId: string,
  { replacements = false }: { readonly replacements?: boolean } = {}
): Promise<readonly string[]> => {
  const { client } = database
  const files = fileStorageMetadataTable()
  const held = await client
    .selectDistinct({ provider: files.storageProvider, store: files.store })
    .from(files)
    .where(eq(files.organizationId, organizationId))
  const owed = await owedKeysOf(client, organizationId)
  const configured = configuredStore()
  const stores = [
    ...held
      .filter(({ provider }) => keepsBytesOutsideCatalog(provider))
      .map(({ provider, store }) => owingStoreOf(provider, configured, store)),
    ...owed.map(({ store }) => store),
    ...(replacements ? await storesOfReplacements(database, organizationId) : []),
  ]
  return [...new Set(stores)].filter((store) => store !== configured?.identity).toSorted()
}

/**
 * How many files of the organisation its store may still hold or be sent: those
 * a delete is owed for, those a server is still replacing, and those one is
 * still sending for the first time, whose bytes may land after everything else
 * went. A file that is several of them counts once. `arriving` names those the
 * erasure passed over as being sent: one that has landed since is a file like
 * any other, which only its next run deletes.
 *
 * One statement, so one look: a write that ends turns its hold, or its claim,
 * into an owed delete in a single transaction, and two reads could each miss
 * it. A replacement begun later sends nothing, since the file's row is gone by
 * then.
 */
export const filesLeftOf = async (
  { client }: DatabaseService,
  organizationId: string,
  arriving: readonly string[] = []
): Promise<number> => {
  const owed = owedObjectDeletesTable()
  const holds = replaceHoldsTable()
  const files = fileStorageMetadataTable()
  const left = await client
    .select({ key: owed.key })
    .from(owed)
    .where(eq(owed.organizationId, organizationId))
    .union(
      client.select({ key: holds.key }).from(holds).where(eq(holds.organizationId, organizationId))
    )
    .union(
      client
        .select({ key: files.key })
        .from(files)
        .where(and(eq(files.organizationId, organizationId), hasSentClaim()))
    )
  return new Set([...left.map(({ key }) => key), ...arriving]).size
}

/**
 * Try again the deletes an earlier erasure of it, or a file deleted before,
 * left owed. A replacement of one of its files that a stopped server left
 * halfway is released first, so the bytes it sent are owed for this erasure to
 * wait on, and no hold names the organisation once it is erased.
 */
export const retryOwedFilesOf = async (
  database: DatabaseService,
  organizationId: string
): Promise<void> => {
  await inReadWriteTransaction(database, (tx) =>
    releaseStaleHoldsIn(tx, Date.now(), { organizationId })
  )
  const owed = await owedKeysOf(database.client, organizationId)
  await removeErasedObjects(
    database,
    organizationId,
    owed.map(({ key }) => key)
  )
}
