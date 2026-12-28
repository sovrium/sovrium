/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Releasing a claim whose bytes may have landed (`catalog-claim.ts`).
 *
 * A claim whose writer RECORDED that it sends bytes to the key
 * ({@link recordClaimSend}) is the one claim that can leave bytes the engine
 * wrote at a key no row describes: the writer died before settling it, or the
 * store never answered its write. Releasing such a claim owes its key a delete
 * in the SAME transaction (`owed-deletes.ts` carries it out). A claim that
 * never recorded a send is released owing nothing: whatever is at its key, the
 * engine did not put there, and is not the engine's to delete.
 */

import { Clock, Effect } from 'effect'
import { isAbandonedS3Request } from '@/domain/errors/s3-timeout-error'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { logError } from '@/infrastructure/logging/logger'
import { claimRow, deleteStaleClaims, isSentClaim, type CatalogClaim } from './catalog-claim'
import { oweByteDeletes } from './owed-ledger'
import { releaseStaleHoldsIn } from './replace-hold'
import { ABANDONED_UPLOAD_WAIT_MS } from './s3-call-policy'
import { attemptStorage, logThenSwallow, storeCodeOf, toStorageError } from './storage-attempt'
import { owingStoreOf, type OwingStore } from './store-identity'
import type { StorageError } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Release every stale claim and every stale replace hold at `key` (as of
 * `nowMs`), owing the key's bytes a delete in the same transaction when a
 * released claim, or a released hold with no settled row at the key, had
 * recorded its send (`replace-hold.ts`). What every write runs first, and a
 * guarded delete once its claim finds the key taken (`owed-delete-guard.ts`),
 * so a writer that died never blocks a key, and never leaves its bytes owed by
 * nobody.
 */
export const releaseStaleClaim = (
  client: Readonly<PortableDb>,
  key: string,
  nowMs: number,
  store: Readonly<OwingStore>
): Effect.Effect<void, StorageError> =>
  withPromiseTransaction(
    client,
    async (tx) => {
      const released = await deleteStaleClaims(tx as PortableDb, key, nowMs)
      // A claim is owed on the store it recorded its bytes go to, for whose file it was.
      for (const claim of released.filter(({ provider }) => isSentClaim(provider))) {
        await oweByteDeletes(tx, owingStoreOf(claim.provider, store, claim.store), [key], {
          organizationId: claim.organizationId,
        })
      }
      await releaseStaleHoldsIn(tx, nowMs, { key })
    },
    toStorageError
  ).pipe(Effect.withSpan('storage.release-stale-claim'))

/**
 * The earliest time the delete owed for a failed write may run: ten minutes
 * from now when the write gave up on a request still in flight (its deadline
 * expired, `s3-call-policy.ts`), which may still land; none otherwise.
 */
export const owedWaitAfter = (failure: unknown): Effect.Effect<Date | undefined> =>
  isAbandonedS3Request(failure)
    ? Clock.currentTimeMillis.pipe(Effect.map((now) => new Date(now + ABANDONED_UPLOAD_WAIT_MS)))
    : Effect.undefined

/** What a write that did not confirm owes beyond its claim's own record. */
export interface UnconfirmedDebt {
  /** The earliest time the owed delete may run ({@link owedWaitAfter}); none: now. */
  readonly notBefore?: Date
  /** The writer recorded its send on the claim: its bytes may land, claim or not. */
  readonly sendRecorded?: boolean
}

/**
 * Withdraw a claim whose write did not confirm, owing its key's bytes a delete
 * on `store` in ONE transaction when the claim recorded its send: the write's
 * outcome is unknown, so bytes may have landed at a key no row now describes,
 * and the next retry removes them unless a row holds the key again by then. A
 * claim that never recorded its send (the write failed before its bytes went)
 * is withdrawn owing nothing. A claim already gone (released as stale, taken
 * by a delete or an erasure) whose writer recorded its send (`sendRecorded`)
 * still owes the key: the removal's own delete may have run before the bytes
 * landed, as for {@link oweBytesWithoutRow}. `notBefore` makes the delete wait
 * (an abandoned request, {@link owedWaitAfter}). Answers whether the claim was
 * still there.
 */
export const releaseClaimOwingBytes = (
  client: Readonly<PortableDb>,
  claim: CatalogClaim,
  store: Readonly<OwingStore>,
  debt: Readonly<UnconfirmedDebt> = {}
): Effect.Effect<boolean, StorageError> =>
  withPromiseTransaction(
    client,
    async (tx) => {
      const files = fileStorageMetadataTable()
      const released = await tx.delete(files).where(claimRow(claim)).returning({
        provider: files.storageProvider,
        store: files.store,
        organizationId: files.organizationId,
      })
      if (released.length === 0) {
        if (debt.sendRecorded === true) {
          await oweByteDeletes(tx, store.identity, [claim.key], {
            notBefore: debt.notBefore,
            organizationId: claim.organizationId,
          })
        }
        return false
      }
      const sent = released.find((row) => isSentClaim(row.provider))
      if (sent !== undefined) {
        await oweByteDeletes(tx, sent.store ?? store.identity, [claim.key], {
          notBefore: debt.notBefore,
          organizationId: sent.organizationId,
        })
      }
      return true
    },
    toStorageError
  ).pipe(Effect.withSpan('storage.release-claim-owing-bytes'))

/** Bytes a write sent to a key, and the customer organisation it wrote them for, if any. */
export type WrittenBytes = Pick<CatalogClaim, 'key' | 'organizationId'>

/**
 * Owe the bytes written at a key a delete on `store`: a write sent them, but the
 * claim or the row that was to describe them went before they were in place (a
 * delete or an erasure took it while the bytes were on their way). That removal owed
 * the key only for what was there THEN, and its delete may have run before
 * these bytes landed, so the write owes them itself. Safe whatever happened
 * since: a retry deletes nothing a row or a write in flight holds
 * (`owed-delete-guard.ts`). A failure is logged without the key, never raised
 * over the write's own answer.
 */
export const oweBytesWithoutRow = (
  client: Readonly<PortableDb>,
  { key, organizationId }: WrittenBytes,
  store: Readonly<OwingStore>
): Effect.Effect<void> =>
  attemptStorage(() => oweByteDeletes(client, store.identity, [key], { organizationId })).pipe(
    // effect-swallow: the write already answers for itself (a refusal, or a stored file whose row a delete removed meanwhile); the failure is logged, without the key.
    logThenSwallow((cause) =>
      logError(
        `[storage] bytes written for a key no row describes could not be owed a delete (${storeCodeOf(cause)})`
      )
    ),
    Effect.withSpan('storage.owe-bytes-without-row')
  )

/**
 * {@link releaseClaimOwingBytes} for a write that already answers for itself:
 * a failure is logged without the key, never raised over the write's answer.
 * `failure` is the write's own: one that gave up on a request still in flight
 * owes the key with a wait ({@link owedWaitAfter}). `sendRecorded`: the write
 * recorded its send, so a claim gone meanwhile still owes the key.
 */
export const releaseUnconfirmedWrite = (
  client: Readonly<PortableDb>,
  claim: CatalogClaim,
  store: Readonly<OwingStore>,
  write: { readonly failure?: unknown; readonly sendRecorded: boolean } = { sendRecorded: false }
): Effect.Effect<void> =>
  owedWaitAfter(write.failure).pipe(
    Effect.flatMap((notBefore) =>
      releaseClaimOwingBytes(client, claim, store, {
        sendRecorded: write.sendRecorded,
        ...(notBefore === undefined ? {} : { notBefore }),
      })
    ),
    // effect-swallow: the write already answers for itself; a claim left behind is released by the next write to the key once stale, which owes its key then if it recorded its send. Logged, without the key.
    logThenSwallow((cause) =>
      logError(
        `[storage] the claim of an unconfirmed write could not be released (${storeCodeOf(cause)})`
      )
    )
  )
