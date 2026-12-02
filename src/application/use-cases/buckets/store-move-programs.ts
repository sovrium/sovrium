/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium storage moved <store>`: the operator says the files and deletes
 * recorded under one store's name are in the store the server uses now (an
 * object store reached under a renamed endpoint, a bucket copied into another
 * one, a folder copied without its mark). Every record of that store is
 * carried to the configured one, in one transaction with its audit entry.
 *
 * It is narrow on purpose: never the configured store itself (under any
 * spelling), never when that store cannot be told, never across providers
 * (bytes do not move between a folder and a bucket by renaming a record),
 * never a store nothing is recorded on, and always confirmed. A configured
 * folder with no mark yet, told it is a store known by its mark, takes that
 * mark (no record changes, the audit entry is written first), unless it holds
 * files of another store, which it then never becomes. Nothing here names a key.
 */

import { Clock, Data, Effect } from 'effect'
import {
  OwedDeletesLedger,
  type FolderStoreFiles,
  type StoreRecordCount,
} from '@/application/ports/services/owed-deletes-ledger'
import { isUnknownLocationStore, providerOfStore } from '@/domain/kernel/identity/store-identity'
import {
  AUDIT_ACTIONS,
  resolveResourceType,
} from '@/domain/models/api/admin/audit-log/action-catalog'
import type { ForgetConsent } from './owed-deletes-programs'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

/** Why a move changed nothing. */
export class StoreMoveRefused extends Data.TaggedError('StoreMoveRefused')<{
  readonly reason:
    | 'no-store'
    | 'unreadable'
    | 'configured'
    | 'other-provider'
    | 'unreachable'
    | 'nothing-recorded'
    | 'other-store'
    | 'unconfirmed'
  /** The store named, as the server names it, when one was. */
  readonly store?: string | undefined
  /** The store taken for configured, when it could be read. */
  readonly configured?: string | undefined
  /** The stores that do have records (a `nothing-recorded` refusal lists them). */
  readonly recorded?: readonly StoreRecordCount[] | undefined
  /** For `other-store`: each other store whose files the configured folder holds, with how many. */
  readonly present?: readonly FolderStoreFiles[] | undefined
  /** For `unconfirmed`: whether there was a terminal to ask in. */
  readonly interactive?: boolean | undefined
}> {}

/** What a move is asked: the old store, and how to confirm. */
export interface MoveRequest {
  readonly store: string | undefined
  /** Ask the operator, given what would move from which store to which. */
  readonly confirm: (move: {
    readonly from: string
    readonly to: string
    readonly files: number
    readonly owed: number
  }) => Effect.Effect<ForgetConsent>
}

/** What a move did: the records it carried, or the mark it gave the configured folder. */
export type MoveOutcome =
  | {
      readonly kind: 'moved'
      readonly from: string
      readonly to: string
      readonly files: number
      readonly owed: number
    }
  | { readonly kind: 'marked'; readonly store: string; readonly directory: string }

/**
 * The audit entry of a move: the operator on the host, the store the server
 * uses (a folder with no mark yet by its path), what moved or now reaches it,
 * and `marked` when the folder took the mark instead of the records moving.
 */
const moveAuditEntry = (
  move: Readonly<{ from: string; to: string; files: number; owed: number; marked?: true }>
): Effect.Effect<Readonly<AuditLogEntry>> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const id = yield* Effect.sync(() => crypto.randomUUID())
    return {
      id,
      timestamp: new Date(now).toISOString(),
      action: AUDIT_ACTIONS.STORAGE_STORE_MOVED,
      actor: { id: null, type: 'system', role: 'operator' },
      resource: {
        type: resolveResourceType(AUDIT_ACTIONS.STORAGE_STORE_MOVED) ?? 'storage.store',
        id: move.to,
      },
      severity: 'warning',
      result: 'success',
      transport: 'cli',
      metadata: {
        from: move.from,
        files: move.files,
        owed: move.owed,
        ...(move.marked === true ? { marked: true } : {}),
      },
    }
  })

/** Why `from` cannot be carried to `configured`, if it cannot: the same store, or another kind. */
const kindRefusal = (
  from: string,
  configured: string
): 'configured' | 'unreachable' | 'other-provider' | undefined => {
  if (from === configured) return 'configured'
  if (isUnknownLocationStore(from) || !['s3', 'local'].includes(providerOfStore(from))) {
    return 'unreachable'
  }
  return providerOfStore(from) === providerOfStore(configured) ? undefined : 'other-provider'
}

/** Whether a move gives the configured folder, which has no mark yet, the mark of `from`. */
const marksFolder = (
  isStoreMark: (store: string) => boolean,
  from: string,
  configured: string
): boolean => !isStoreMark(configured) && isStoreMark(from)

/** The move asked, once every refusal before the confirmation has passed. */
const plannedMove = Effect.fn('buckets.plan-store-move')(function* (typed: string) {
  const ledger = yield* OwedDeletesLedger
  const configured = yield* ledger.configuredStore
  if (configured === undefined) {
    return yield* new StoreMoveRefused({ reason: 'unreadable', store: typed })
  }
  const from = ledger.canonicalStore(typed)
  const refused = kindRefusal(from, configured)
  if (refused !== undefined) {
    return yield* new StoreMoveRefused({ reason: refused, store: from, configured })
  }
  const recorded = yield* ledger.recordsPerStore
  const counts = recorded.find((entry) => entry.store === from)
  if (counts === undefined || (counts.files === 0 && counts.owed === 0)) {
    return yield* new StoreMoveRefused({
      reason: 'nothing-recorded',
      store: from,
      configured,
      recorded: recorded.filter((entry) => entry.store !== configured),
    })
  }
  // A folder holding another store's files never takes the mark: that store's deletes would reach them.
  if (marksFolder(ledger.isStoreMark, from, configured)) {
    const present = (yield* ledger.configuredFolderMarks).filter((mark) => mark.store !== from)
    if (present.length > 0) {
      return yield* new StoreMoveRefused({
        reason: 'other-store',
        store: from,
        configured,
        present,
      })
    }
  }
  return { from, to: configured, files: counts.files, owed: counts.owed }
})

/**
 * Carry every record of one store the server does not use to the store it
 * does, recording the move in the audit log; or, for a configured folder with
 * no mark yet, give it the mark of the store named.
 */
export const moveStore = Effect.fn('buckets.move-store')(function* (request: MoveRequest) {
  const typed = request.store?.trim() ?? ''
  if (typed === '') return yield* new StoreMoveRefused({ reason: 'no-store' })
  const ledger = yield* OwedDeletesLedger
  const move = yield* plannedMove(typed)
  const consent = yield* request.confirm(move)
  if (consent !== 'yes') {
    return yield* new StoreMoveRefused({
      reason: 'unconfirmed',
      store: move.from,
      configured: move.to,
      interactive: consent === 'no',
    })
  }
  // A configured folder with no mark yet IS the store named: it takes its mark.
  if (marksFolder(ledger.isStoreMark, move.from, move.to)) {
    const audit = yield* moveAuditEntry({ ...move, marked: true })
    const directory = yield* ledger.markConfiguredFolder(move.from, audit)
    const outcome: MoveOutcome = { kind: 'marked', store: move.from, directory }
    return outcome
  }
  const moved = yield* ledger.move(move.from, move.to, yield* moveAuditEntry(move))
  const outcome: MoveOutcome = { kind: 'moved', from: move.from, to: move.to, ...moved }
  return outcome
})
