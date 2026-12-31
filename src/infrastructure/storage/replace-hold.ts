/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A replace HOLD: the row a replacing write onto a stored file takes before it
 * sends any byte, and releases when it answers (`replace-settled-row.ts`).
 *
 * Keys are one keyspace across buckets. Without a hold, a delete of the stored
 * row followed by a create of the same key, both inside the replace's window,
 * ends with the replace's bytes over the newcomer's file. So every claim of a
 * free key looks for a live hold once its claim is committed
 * (`claim-then-check.ts`) and refuses when it finds one; and the replace,
 * once its hold is committed, reads the row again by its id. Of a claim and a
 * hold committed at the same moment, at least one sees the other.
 *
 * A hold lives in its own table, never in the file's row, which a delete
 * removes: no download, listing, export or console page reads it. It records
 * when its bytes are sent; released with its bytes sent and no settled row at
 * the key, it owes the key a delete in the same transaction, so a refused or
 * interrupted replace never leaves bytes owed by nothing. A hold older than
 * the claim bound ({@link CLAIM_STALE_AFTER_MS}) is stale: claims ignore it,
 * and the next write to its key and the owed-delete sweep release it.
 *
 * The owed-delete guard takes a hold of its own (a GUARD hold, its token
 * `guard:<id>`) while it deletes another store's leftover bytes under a row
 * that records a different store (`owed-delete-guard.ts`): it then deletes
 * only when no replace hold is live, and a replace, once its own hold is
 * committed, refuses while a guard hold is live. Of the two holds, at least
 * one side sees the other, so the guard never deletes bytes a replace has
 * sent. A guard hold never records a send, so its release owes nothing.
 *
 * A hold names its key and the customer organisation whose file is replaced,
 * from the moment it is taken: the server releasing it may not be the one that
 * took it, and the delete it owes says whose the bytes were. It names nothing
 * else about the file, nor the person; no log line here names a key.
 */

import { and, eq, gte, like, lt, not, or, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { isSecondStorageKeySpelling } from '@/domain/kernel/identity/storage-key'
import { areDifferentStores } from '@/domain/kernel/identity/store-identity'
import {
  fileStorageMetadataTable,
  replaceHoldsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { logError } from '@/infrastructure/logging/logger'
import { devTimelineCreatedAt } from '@/infrastructure/process/server-boot-instant'
import { bucketColumnValue } from './bytea-adapter'
import { CLAIM_STALE_AFTER_MS, notClaimed } from './catalog-claim'
import { secondSpellingPattern } from './key-spelling-catalog'
import { oweByteDeletes, type LedgerWriter } from './owed-ledger'
import { attemptStorage, logThenSwallow, storeCodeOf, toStorageError } from './storage-attempt'
import type { BucketBinding, StorageError } from '@/application/ports/services/storage-service'
import type { StorageKeyComparison } from '@/domain/kernel/identity/storage-key'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** One replacing write's hold: its token, its key, the store its bytes go to, and whose file it is. */
export interface ReplaceHold {
  readonly token: string
  readonly key: string
  readonly store: string
  /** The customer organisation of the file replaced; `null` for a file of none. */
  readonly organizationId: string | null
}

/**
 * Hold `key` for a replace whose bytes go to `store` (its identity), on behalf
 * of a write recording `bucket` over a file of `organizationId`. Committed on
 * its own, before any byte is sent.
 */
export const takeHold = async (
  client: PortableDb,
  { bucket, ...held }: Omit<ReplaceHold, 'token'> & { readonly bucket: BucketBinding }
): Promise<ReplaceHold> => {
  const hold: ReplaceHold = { token: crypto.randomUUID(), ...held }
  await client.insert(replaceHoldsTable()).values({
    ...hold,
    bucket: bucketColumnValue(bucket),
    sent: false,
    // On a host pinned with `SOVRIUM_DEV_CLOCK`, dated as a claim is.
    ...devTimelineCreatedAt(),
  })
  return hold
}

/** The prefix of a guard hold's token: the owed-delete guard's, never a replace's. */
const GUARD_TOKEN_PREFIX = 'guard:'

/**
 * Hold `key` for the owed-delete guard deleting bytes `store` keeps at it
 * while the key's row records another store. Committed on its own, before the
 * guard looks for a replace hold; it records no bucket, no organisation and
 * never a send, so it never owes anything.
 */
export const takeGuardHold = async (
  client: PortableDb,
  input: { readonly key: string; readonly store: string }
): Promise<ReplaceHold> => {
  const hold: ReplaceHold = {
    token: `${GUARD_TOKEN_PREFIX}${crypto.randomUUID()}`,
    key: input.key,
    store: input.store,
    organizationId: null,
  }
  await client.insert(replaceHoldsTable()).values({
    ...hold,
    bucket: null,
    sent: false,
    ...devTimelineCreatedAt(),
  })
  return hold
}

/**
 * Record on the hold that its bytes go now, just before they are sent. `false`
 * when the hold is gone (released as stale), and the replace then sends nothing.
 */
export const recordHoldSend = async (client: PortableDb, hold: ReplaceHold): Promise<boolean> => {
  const holds = replaceHoldsTable()
  const recorded = await client
    .update(holds)
    .set({ sent: true })
    .where(eq(holds.token, hold.token))
    .returning({ token: holds.token })
  return recorded.length > 0
}

/**
 * Whether a settled row (never a claim) is at `key` whose bytes may be on
 * `store`: the bytes there are that row's. Only a row that recorded a store
 * certainly different from `store` (two different marks) does not own what
 * `store` keeps at the key; a store under a second name is read as the same.
 */
const settledRowAt = async (writer: LedgerWriter, key: string, store: string): Promise<boolean> => {
  const files = fileStorageMetadataTable()
  const rows = await writer
    .select({ store: files.store })
    .from(files)
    .where(and(eq(files.key, key), notClaimed()))
    .limit(1)
  const row = rows[0]
  return row !== undefined && !areDifferentStores(row.store, store)
}

/** What the release of a hold reads of it. */
type ReleasedHold = Omit<ReplaceHold, 'token'> & { readonly sent: boolean }

/** The columns of a hold its release reads. */
const releasedColumns = () => {
  const { key, store, sent, organizationId } = replaceHoldsTable()
  return { key, store, sent, organizationId }
}

/**
 * Released holds whose bytes were sent owe their key on their store, for the
 * organisation whose file they replaced, unless a settled row holds it; `notBefore` makes that delete wait (`owed-ledger.ts`).
 */
const oweReleased = async (
  writer: LedgerWriter,
  released: readonly ReleasedHold[],
  notBefore?: Date
): Promise<void> => {
  for (const hold of released.filter((row) => row.sent)) {
    if (!(await settledRowAt(writer, hold.key, hold.store)))
      await oweByteDeletes(writer, hold.store, [hold.key], {
        notBefore,
        organizationId: hold.organizationId,
      })
  }
}

/**
 * Release `hold`, owing its key in the SAME transaction when its bytes were
 * sent and no settled row holds the key: the replace answered with a refusal,
 * a failure or an interruption, and its bytes may be at a key no row
 * describes. A replace that succeeded leaves its settled row, and owes nothing.
 *
 * `sent` is what the replace itself knows: whether it recorded its send. A
 * hold already released as stale while the bytes were on their way owed
 * nothing if the row still held the key then; the bytes that landed after
 * are owed here, on the same terms, so no slow replace leaves them owed by
 * nothing. `notBefore` is set for a replace that gave up on a request still in
 * flight: the delete it owes waits until then, since the request may land.
 */
export const releaseHold = (
  client: Readonly<PortableDb>,
  hold: ReplaceHold,
  sent: boolean,
  notBefore?: Date
): Effect.Effect<void, StorageError> =>
  withPromiseTransaction(
    client,
    async (tx) => {
      const holds = replaceHoldsTable()
      const released = await (tx as PortableDb)
        .delete(holds)
        .where(eq(holds.token, hold.token))
        .returning(releasedColumns())
      await oweReleased(tx, released.length > 0 ? released : [{ ...hold, sent }], notBefore)
    },
    toStorageError
  ).pipe(Effect.withSpan('storage.release-replace-hold'))

/** {@link releaseHold} for a replace that already answers for itself: a failure is logged, without the key. */
export const releaseHoldQuietly = (
  client: Readonly<PortableDb>,
  hold: ReplaceHold,
  sent: boolean,
  notBefore?: Date
): Effect.Effect<void> =>
  releaseHold(client, hold, sent, notBefore).pipe(
    // effect-swallow: the replace already answers for itself; the hold left behind goes stale, and its release then owes the key if its bytes were sent. Logged, without the key.
    logThenSwallow((cause) =>
      logError(`[storage] a replace's hold could not be released (${storeCodeOf(cause)})`)
    )
  )

/**
 * Delete the holds older than the claim bound as of `nowMs` (at `key` only, or
 * on the files of `organizationId` only, when given), owing each sent one's key
 * on its store unless a settled row holds it. Run inside the transaction of the
 * caller's own stale release.
 */
export const releaseStaleHoldsIn = async (
  writer: LedgerWriter,
  nowMs: number,
  only: { readonly key?: string; readonly organizationId?: string } = {}
): Promise<number> => {
  const holds = replaceHoldsTable()
  const stale = lt(holds.createdAt, new Date(nowMs - CLAIM_STALE_AFTER_MS))
  const released = await writer
    .delete(holds)
    .where(
      and(
        stale,
        only.key === undefined ? undefined : eq(holds.key, only.key),
        only.organizationId === undefined
          ? undefined
          : eq(holds.organizationId, only.organizationId)
      )
    )
    .returning(releasedColumns())
  await oweReleased(writer, released)
  return released.length
}

/**
 * Release every stale hold, owing a sent one's key: what the owed-delete sweep
 * runs first, so a replace whose writer died never outlives one sweep past the
 * claim bound. Answers how many were released.
 */
export const releaseStaleHolds = (
  client: Readonly<PortableDb>,
  nowMs: number
): Effect.Effect<number, StorageError> =>
  withPromiseTransaction(client, (tx) => releaseStaleHoldsIn(tx, nowMs), toStorageError).pipe(
    Effect.withSpan('storage.release-stale-holds')
  )

/** Which holds a look counts: every hold, a replace's only, or the guard's only. */
type HoldKind = 'any' | 'replace' | 'guard'

const kindFilter = (kind: HoldKind) => {
  const holds = replaceHoldsTable()
  const guard = like(holds.token, `${GUARD_TOKEN_PREFIX}%`)
  if (kind === 'guard') return guard
  return kind === 'replace' ? not(guard) : undefined
}

/**
 * The bucket of a live hold of `kind` at `key`, or at a spelling of it the
 * store lands on the same object; `undefined` when none is there. A hold older
 * than the claim bound has no living writer and is not counted.
 */
const liveHoldAt = async (
  client: PortableDb,
  look: {
    readonly key: string
    readonly store: Readonly<StorageKeyComparison>
    readonly nowMs: number
    readonly kind: HoldKind
  }
): Promise<{ readonly bucket: string | null } | undefined> => {
  const { key, store, nowMs, kind } = look
  const holds = replaceHoldsTable()
  const rows = await client
    .select({ key: holds.key, bucket: holds.bucket })
    .from(holds)
    .where(
      and(
        gte(holds.createdAt, new Date(nowMs - CLAIM_STALE_AFTER_MS)),
        or(eq(holds.key, key), sql`lower(${holds.key}) like ${secondSpellingPattern(key)}`),
        kindFilter(kind)
      )
    )
  const match = rows.find(
    (row) => row.key === key || isSecondStorageKeySpelling(row.key, key, store)
  )
  return match === undefined ? undefined : { bucket: match.bucket }
}

/** A live hold of any kind at `key` (what a claim of a free key refuses at), as a storage step. */
export const findLiveHold = (
  client: PortableDb,
  key: string,
  store: Readonly<StorageKeyComparison>,
  nowMs: number
): Effect.Effect<{ readonly bucket: string | null } | undefined, StorageError> =>
  attemptStorage(() => liveHoldAt(client, { key, store, nowMs, kind: 'any' }))

/** Whether a live REPLACE hold is at `key` (what the guard backs off at), as a storage step. */
export const isReplaceHeld = (
  client: PortableDb,
  key: string,
  store: Readonly<StorageKeyComparison>,
  nowMs: number
): Effect.Effect<boolean, StorageError> =>
  attemptStorage(() => liveHoldAt(client, { key, store, nowMs, kind: 'replace' })).pipe(
    Effect.map((hold) => hold !== undefined)
  )

/** Whether a live GUARD hold is at `key` (what a replace refuses at), as a storage step. */
export const isGuardHeld = (
  client: PortableDb,
  key: string,
  store: Readonly<StorageKeyComparison>,
  nowMs: number
): Effect.Effect<boolean, StorageError> =>
  attemptStorage(() => liveHoldAt(client, { key, store, nowMs, kind: 'guard' })).pipe(
    Effect.map((hold) => hold !== undefined)
  )
