/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium storage transfer <store>`: the operator carries the files kept in
 * the database to the bucket or folder the server now uses. Each file is
 * written there, read back and checked (size and SHA-256), then its record
 * moves and the database drops its copy, in one transaction. An object
 * already at the key is replaced and checked, so a transfer that stopped
 * part-way resumes when run again. A file that fails its check stays in the
 * database.
 *
 * It refuses, changing nothing, a running server, unreadable `STORAGE_*`
 * variables, a server store that is the database, a source other than the
 * database, a database holding no file, and no confirmation. Nothing here
 * names a key.
 */

import { Clock, Data, Effect, Ref } from 'effect'
import {
  StoreTransfer,
  type TransferFile,
  type TransferTarget,
} from '@/application/ports/services/store-transfer'
import {
  AUDIT_ACTIONS,
  resolveResourceType,
} from '@/domain/models/api/admin/audit-log/action-catalog'
import type { ForgetConsent } from './owed-deletes-programs'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

/** The one source a transfer reads: the database's own file store. */
export const DATABASE_STORE = 'bytea'

/** Why a transfer changed nothing. */
export class StoreTransferRefused extends Data.TaggedError('StoreTransferRefused')<{
  readonly reason:
    | 'no-store'
    | 'running'
    | 'unreadable'
    | 'target-is-database'
    | 'not-database'
    | 'nothing-kept'
    | 'unconfirmed'
  /** The source named. */
  readonly store?: string | undefined
  /** The server's store, when it could be read. */
  readonly target?: string | undefined
  /** For `unreadable`: the variable at fault, when one is. */
  readonly variable?: string | undefined
  /** For `unconfirmed`: whether there was a terminal to ask in. */
  readonly interactive?: boolean | undefined
}> {}

/** What a transfer is asked: the source store, and how to confirm. */
export interface TransferRequest {
  readonly store: string | undefined
  readonly confirm: (transfer: {
    readonly to: string
    readonly files: number
    readonly bytes: number
  }) => Effect.Effect<ForgetConsent>
}

/** What a transfer did: the files it carried, and those whose check failed. */
export interface TransferOutcome {
  readonly to: string
  readonly files: number
  readonly bytes: number
  readonly failed: number
}

type TargetStore = Extract<TransferTarget, { kind: 'store' }>

/** The audit entry of a transfer: the operator on the host, the target store and the counts. */
const transferAuditEntry = (
  transfer: Readonly<{ to: string; files: number; bytes: number }>
): Effect.Effect<Readonly<AuditLogEntry>> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const id = yield* Effect.sync(() => crypto.randomUUID())
    return {
      id,
      timestamp: new Date(now).toISOString(),
      action: AUDIT_ACTIONS.STORAGE_STORE_TRANSFERRED,
      actor: { id: null, type: 'system', role: 'operator' },
      resource: {
        type: resolveResourceType(AUDIT_ACTIONS.STORAGE_STORE_TRANSFERRED) ?? 'storage.store',
        id: transfer.to,
      },
      severity: 'warning',
      result: 'success',
      transport: 'cli',
      metadata: { from: DATABASE_STORE, files: transfer.files, bytes: transfer.bytes },
    }
  })

const totalBytes = (files: readonly TransferFile[]): number =>
  files.reduce((total, file) => total + file.size, 0)

/** The transfer asked, once every refusal before the confirmation has passed. */
const plannedTransfer = Effect.fn('buckets.plan-store-transfer')(function* (typed: string) {
  const transfer = yield* StoreTransfer
  if (yield* transfer.serverRunning) {
    return yield* new StoreTransferRefused({ reason: 'running', store: typed })
  }
  const target = yield* transfer.target
  if (target.kind === 'unreadable') {
    return yield* new StoreTransferRefused({
      reason: 'unreadable',
      store: typed,
      variable: target.variable,
    })
  }
  if (target.provider === DATABASE_STORE) {
    return yield* new StoreTransferRefused({
      reason: 'target-is-database',
      store: typed,
      target: target.store,
    })
  }
  if (typed !== DATABASE_STORE) {
    return yield* new StoreTransferRefused({
      reason: 'not-database',
      store: typed,
      target: target.store,
    })
  }
  const files = yield* transfer.databaseFiles
  if (files.length === 0) {
    return yield* new StoreTransferRefused({
      reason: 'nothing-kept',
      store: typed,
      target: target.store,
    })
  }
  return { target, files }
})

/** Copy, check and settle one file: whether it now lives on the target store. */
const transferOne = (file: TransferFile, target: TargetStore) =>
  Effect.gen(function* () {
    const transfer = yield* StoreTransfer
    const verdict = yield* transfer.copy(file)
    if (verdict !== 'verified') return false
    yield* transfer.settle(file, target)
    return true
  })

/**
 * Carry `files` one at a time: a stop between two leaves every file on one
 * store or the other. The files already moved are recorded even when a later
 * one stops the run: their records changed store, and the audit log says so.
 */
const carryEach = (files: readonly TransferFile[], target: TargetStore) =>
  Effect.gen(function* () {
    const moved = yield* Ref.make<readonly TransferFile[]>([])
    const outcomeOf = (carried: readonly TransferFile[]): TransferOutcome => ({
      to: target.store,
      files: carried.length,
      bytes: totalBytes(carried),
      failed: files.length - carried.length,
    })
    const recordMoved = Effect.gen(function* () {
      const carried = yield* Ref.get(moved)
      if (carried.length === 0) return
      yield* (yield* StoreTransfer).record(yield* transferAuditEntry(outcomeOf(carried)))
    })
    yield* Effect.forEach(
      files,
      (file) =>
        transferOne(file, target).pipe(
          Effect.flatMap((settled) =>
            settled ? Ref.update(moved, (carried) => [...carried, file]) : Effect.void
          )
        ),
      { discard: true }
    ).pipe(
      Effect.tapError(() =>
        recordMoved.pipe(
          Effect.tapCause((cause) =>
            Effect.logError(
              '[storage] the files transferred before the stop were not recorded',
              cause
            )
          ),
          // effect-swallow: the run's own failure is what the caller is told; this one is logged above and must not hide it.
          Effect.ignore
        )
      )
    )
    yield* recordMoved
    return outcomeOf(yield* Ref.get(moved))
  })

/**
 * Carry every file kept in the database to the store the server uses,
 * recording the transfer in the audit log.
 */
export const transferStore = Effect.fn('buckets.transfer-store')(function* (
  request: TransferRequest
) {
  const typed = request.store?.trim() ?? ''
  if (typed === '') return yield* new StoreTransferRefused({ reason: 'no-store' })
  const { target, files } = yield* plannedTransfer(typed)
  const consent = yield* request.confirm({
    to: target.store,
    files: files.length,
    bytes: totalBytes(files),
  })
  if (consent !== 'yes') {
    return yield* new StoreTransferRefused({
      reason: 'unconfirmed',
      store: typed,
      target: target.store,
      interactive: consent === 'no',
    })
  }
  return yield* carryEach(files, target)
})
