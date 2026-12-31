/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A catalog CLAIM: the row a replacing write onto a free key inserts BEFORE it
 * stores its bytes, so a create-only write racing it loses the row race instead
 * of ending up described by a row holding the other writer's bytes.
 *
 * A claim is an ordinary `file_storage_metadata` row whose `storage_provider`
 * carries {@link CLAIM_PROVIDER_PREFIX}. Until its bytes are stored it is
 * invisible: catalog reads, store listings and downloads treat its key as
 * absent. Once the bytes are stored the claim is SETTLED — its provider becomes
 * the real one. A claim whose writer died before settling it is released by
 * the next write to its key once it is older than {@link CLAIM_STALE_AFTER_MS},
 * so a crash never blocks a key for good.
 *
 * Every claim carries its own writer's token in its marker, and settling or
 * releasing one is a conditional update on that exact marker. A writer slow
 * enough to see its claim released as stale, and the key claimed again by a
 * later writer, therefore finds no row to settle and refuses: it never settles
 * the later writer's claim, and the key is settled at most once per claim.
 * What the margin alone bounds is the store: such a writer's bytes may already
 * have landed, which is why {@link CLAIM_STALE_AFTER_MS} sits above the
 * longest a write may run.
 *
 * A writer about to send bytes to a free key first records it on its own
 * marker ({@link recordClaimSend}): only such a claim can leave bytes the
 * engine wrote at a key no row describes, so only its release owes the key a
 * delete (`owed-deletes.ts`).
 *
 * {@link isClaim} is the ONE spelling of "this row is a claim"; every reader
 * of the catalog that must not see one goes through it or {@link notClaimed}.
 */

import { and, eq, gte, inArray, like, lt, sql, type SQL } from 'drizzle-orm'
import { bucketUploadTimeoutMs } from '@/domain/models/process-env/bucket-upload-timeout'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** The `storage_provider` prefix of a row whose bytes are not stored yet. */
export const CLAIM_PROVIDER_PREFIX = 'claim:'

/** The least a claim waits before it is stale, whatever the upload ceiling: fifteen minutes. */
const CLAIM_STALE_FLOOR_MS = 15 * 60_000

/** How long past the upload ceiling a claim waits: the write's own completion, with a margin. */
const CLAIM_STALE_MARGIN_MS = 5 * 60_000

/**
 * How old a claim may get before the next write to its key releases it, for
 * writes bounded by `ceilingMs`. A replacing write settles its claim as soon
 * as its bytes are stored, and an S3 write is bounded by its progress within
 * the upload's ceiling (`BUCKET_UPLOAD_TIMEOUT_MS`): it is aborted once it
 * stops moving, or once the ceiling passes. A claim older than the ceiling
 * plus a margin has no living writer.
 */
export const claimStaleAfterMs = (ceilingMs: number): number =>
  Math.max(CLAIM_STALE_FLOOR_MS, ceilingMs + CLAIM_STALE_MARGIN_MS)

/** {@link claimStaleAfterMs} of this server's upload ceiling, read at start. */
export const CLAIM_STALE_AFTER_MS = claimStaleAfterMs(bucketUploadTimeoutMs(process.env))

/**
 * The `storage_provider` a claim made for `provider` (`local`, `s3`) by the
 * writer holding `token` records: the marker its settle and release match.
 */
export const claimProviderOf = (provider: string, token: string): string =>
  `${CLAIM_PROVIDER_PREFIX}${provider}:${token}`

/** What a claim's marker becomes once its writer is about to send bytes to the key. */
const SENT_SUFFIX = ':sent'

/** The marker a claim carries once its writer recorded that it sends bytes to the key. */
export const sentMarkerOf = (marker: string): string => `${marker}${SENT_SUFFIX}`

/**
 * Whether a row's `storage_provider` is a claim whose writer recorded that it
 * sends bytes to the key: the only claim whose key may hold bytes the engine
 * wrote, and so the only one whose release owes them a delete.
 */
export const isSentClaim = (storageProvider: string): boolean =>
  storageProvider.startsWith(CLAIM_PROVIDER_PREFIX) && storageProvider.endsWith(SENT_SUFFIX)

/** The condition that holds for a claim, whoever's: the one test of "is a claim". */
export const isClaim = (): SQL => {
  const files = fileStorageMetadataTable()
  return like(files.storageProvider, `${CLAIM_PROVIDER_PREFIX}%`)
}

/** The condition that leaves out every claim: what a reader of the catalog adds. */
export const notClaimed = (): SQL => sql`not (${isClaim()})`

/**
 * The condition that holds for a claim whose writer recorded its send
 * ({@link isSentClaim}): its bytes may be at the key, or on their way there.
 */
export const hasSentClaim = (): SQL => {
  const files = fileStorageMetadataTable()
  return like(files.storageProvider, `${CLAIM_PROVIDER_PREFIX}%${SENT_SUFFIX}`)
}

/**
 * The condition that holds for a claim whose bytes may still be on their way
 * as of `nowMs`: its send is recorded, and it is not stale yet. Its row is the
 * one thing that says so: once it is removed, a delete tried before the bytes
 * land finds nothing, and is counted as done.
 */
export const isBeingSent = (nowMs: number): SQL => {
  const files = fileStorageMetadataTable()
  return and(hasSentClaim(), gte(files.createdAt, new Date(nowMs - CLAIM_STALE_AFTER_MS))) as SQL
}

/** A claim released as stale: its marker, the store it recorded its bytes go to, and whose file it was. */
export interface ReleasedClaim {
  readonly provider: string
  readonly store: string | null
  readonly organizationId: string | null
}

/**
 * Delete every claim at `key` older than {@link CLAIM_STALE_AFTER_MS}, as of
 * `nowMs`, answering the claims deleted. Run it through `releaseStaleClaim`
 * (`owed-deletes.ts`), which owes the key when a deleted claim had sent bytes.
 */
export const deleteStaleClaims = async (
  client: PortableDb,
  key: string,
  nowMs: number
): Promise<readonly ReleasedClaim[]> => {
  const files = fileStorageMetadataTable()
  const deleted = await client
    .delete(files)
    .where(
      and(
        eq(files.key, key),
        isClaim(),
        lt(files.createdAt, new Date(nowMs - CLAIM_STALE_AFTER_MS))
      )
    )
    .returning({
      provider: files.storageProvider,
      store: files.store,
      organizationId: files.organizationId,
    })
  return deleted
}

/** Whether the row at `key` is a claim that has not been settled. */
export const isClaimed = async (client: PortableDb, key: string): Promise<boolean> => {
  const files = fileStorageMetadataTable()
  const rows = await client
    .select({ key: files.key })
    .from(files)
    .where(and(eq(files.key, key), isClaim()))
    .limit(1)
  return rows.length > 0
}

/** One writer's claim: the key, the provider it settles to, its own marker, and whose file it is. */
export interface CatalogClaim {
  readonly key: string
  readonly provider: string
  readonly marker: string
  /** The customer organisation of the write, for the delete owed once the claim's row is gone. */
  readonly organizationId: string | null
}

/** The row of `claim`, whether or not its writer recorded a send: what settles and releases match. */
export const claimRow = (claim: CatalogClaim): SQL => {
  const files = fileStorageMetadataTable()
  return and(
    eq(files.key, claim.key),
    inArray(files.storageProvider, [claim.marker, sentMarkerOf(claim.marker)])
  ) as SQL
}

/**
 * Record, on the claim's own marker, that its writer sends bytes to the key
 * now: called only once the store reported the key free, just before the
 * bytes go. `false` when the claim is no longer there (released as stale), and
 * then the writer must not send.
 */
export const recordClaimSend = async (
  client: PortableDb,
  claim: CatalogClaim
): Promise<boolean> => {
  const files = fileStorageMetadataTable()
  const recorded = await client
    .update(files)
    .set({ storageProvider: sentMarkerOf(claim.marker) })
    .where(and(eq(files.key, claim.key), eq(files.storageProvider, claim.marker)))
    .returning({ key: files.key })
  return recorded.length > 0
}

/**
 * The claim becomes an ordinary row; `false` when it is no longer there. The
 * update matches the claim's own marker, so a claim released as stale and
 * taken again by another writer is never settled by this one.
 */
export const settleClaim = async (client: PortableDb, claim: CatalogClaim): Promise<boolean> => {
  const files = fileStorageMetadataTable()
  const settled = await client
    .update(files)
    .set({ storageProvider: claim.provider })
    .where(claimRow(claim))
    .returning({ key: files.key })
  return settled.length > 0
}

/**
 * Remove the claim, and only it, owing nothing: its bytes were never sent, or
 * the store answered that the key was taken, so nothing of this write is there.
 */
export const releaseClaim = async (client: PortableDb, claim: CatalogClaim): Promise<void> => {
  const files = fileStorageMetadataTable()
  await client.delete(files).where(claimRow(claim))
}

/**
 * Remove the row a claim settled into: its bytes were staged but could not be
 * moved to the key, so the row would describe a file that is not there.
 */
export const withdrawSettledClaim = async (
  client: PortableDb,
  claim: CatalogClaim
): Promise<void> => {
  const files = fileStorageMetadataTable()
  await client
    .delete(files)
    .where(and(eq(files.key, claim.key), eq(files.storageProvider, claim.provider)))
}

/** How many keys one claim lookup binds: well under every dialect's parameter limit. */
const CLAIM_LOOKUP_CHUNK = 500

/** The keys among `chunk` a claim holds. */
const claimedAmong = async (
  client: PortableDb,
  chunk: readonly string[]
): Promise<readonly string[]> => {
  const files = fileStorageMetadataTable()
  const rows = await client
    .select({ key: files.key })
    .from(files)
    .where(and(inArray(files.key, [...chunk]), isClaim()))
  return rows.map((row) => row.key)
}

/** `keys` without the ones a claim holds: a listing names no file whose bytes are not stored. */
export const withoutClaimedKeys = async (
  client: PortableDb,
  keys: readonly string[]
): Promise<readonly string[]> => {
  const chunks = Array.from({ length: Math.ceil(keys.length / CLAIM_LOOKUP_CHUNK) }, (_, n) =>
    keys.slice(n * CLAIM_LOOKUP_CHUNK, (n + 1) * CLAIM_LOOKUP_CHUNK)
  )
  const held = new Set(
    (await Promise.all(chunks.map((chunk) => claimedAmong(client, chunk)))).flat()
  )
  return held.size === 0 ? keys : keys.filter((key) => !held.has(key))
}
