/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium storage owed` and `sovrium storage forget-owed`: the file deletes
 * still owed, per store, and forgetting those of a store the operator emptied
 * herself.
 *
 * Forgetting a delete drops a promise made on someone's behalf, possibly an
 * erased person's, so it is narrow on purpose: one store named exactly, never
 * the store the server uses (its deletes are carried out by the next sweep),
 * never when that store cannot be told (the `STORAGE_*` variables cannot be
 * read), only the entries read before the confirmation (a delete owed again
 * meanwhile stays), and always recorded in the audit log, in the same
 * transaction. Nothing here names a key: a key carries its uploader's file
 * name.
 */

import { Clock, Data, Effect } from 'effect'
import {
  OwedDeletesLedger,
  type OwedStoreCount,
} from '@/application/ports/services/owed-deletes-ledger'
import { isUnknownLocationStore } from '@/domain/kernel/identity/store-identity'
import {
  AUDIT_ACTIONS,
  resolveResourceType,
} from '@/domain/models/api/admin/audit-log/action-catalog'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

/** What happens to a store's owed deletes. */
export type OwedStoreState = 'configured' | 'elsewhere' | 'unreachable'

/** One store's owed deletes, and what happens to them. */
export interface OwedStoreLine extends OwedStoreCount {
  readonly state: OwedStoreState
}

/** What happens to the deletes owed on `store`, given the store the server is configured with. */
export const owedStoreState = (store: string, configured: string | undefined): OwedStoreState => {
  if (store === configured) return 'configured'
  // A debt whose store could not be named: no server ever reaches it.
  return isUnknownLocationStore(store) ? 'unreachable' : 'elsewhere'
}

/** The owed deletes, per store (largest count first), and the store taken for configured. */
export const listOwedDeletes = Effect.gen(function* () {
  const ledger = yield* OwedDeletesLedger
  const configured = yield* ledger.configuredStore
  const counts = yield* ledger.countsPerStore
  const stores: readonly OwedStoreLine[] = counts.map((count) => ({
    ...count,
    state: owedStoreState(count.store, configured),
  }))
  return { configured, stores }
}).pipe(Effect.withSpan('buckets.list-owed-deletes'))

/** Why a forget removed nothing. */
export class OwedForgetRefused extends Data.TaggedError('OwedForgetRefused')<{
  readonly reason: 'no-store' | 'unreadable' | 'configured' | 'nothing-owed' | 'unconfirmed'
  /** The store named, when one was. */
  readonly store?: string | undefined
  /** The store taken for configured, when it could be read. */
  readonly configured?: string | undefined
  /** The stores that do owe deletes (a `nothing-owed` refusal lists them). */
  readonly owing?: readonly OwedStoreCount[] | undefined
  /** For `unconfirmed`: whether there was a terminal to ask in. */
  readonly interactive?: boolean | undefined
}> {}

/** What the operator answered: yes, no, or nothing, since there is no terminal and no `--yes`. */
export type ForgetConsent = 'yes' | 'no' | 'no-terminal'

/** What a forget is asked: the store, named as `owed` prints it, and how to confirm. */
export interface ForgetRequest {
  readonly store: string | undefined
  /** Ask the operator, given how many deletes would be forgotten on which store. */
  readonly confirm: (store: string, count: number) => Effect.Effect<ForgetConsent>
}

/** The audit entry of a forget: the operator on the host, the store, the count. */
const forgetAuditEntry = (store: string, count: number): Effect.Effect<Readonly<AuditLogEntry>> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const id = yield* Effect.sync(() => crypto.randomUUID())
    return {
      id,
      timestamp: new Date(now).toISOString(),
      action: AUDIT_ACTIONS.STORAGE_OWED_DELETES_FORGOTTEN,
      actor: { id: null, type: 'system', role: 'operator' },
      resource: {
        type: resolveResourceType(AUDIT_ACTIONS.STORAGE_OWED_DELETES_FORGOTTEN) ?? 'storage.store',
        id: store,
      },
      severity: 'warning',
      result: 'success',
      transport: 'cli',
      metadata: { count },
    }
  })

/**
 * Forget every delete owed on one store the server does not use, as read
 * before the confirmation, recording it in the audit log. Answers the store,
 * how many were forgotten, and the store taken for configured.
 */
export const forgetOwedDeletes = Effect.fn('buckets.forget-owed-deletes')(function* (
  request: ForgetRequest
) {
  const { store } = request
  if (store === undefined || store.trim() === '') {
    return yield* new OwedForgetRefused({ reason: 'no-store' })
  }
  const ledger = yield* OwedDeletesLedger
  const configured = yield* ledger.configuredStore
  if (configured === undefined) return yield* new OwedForgetRefused({ reason: 'unreadable', store })
  // A local folder named by its path is the store its mark names (or its path, with none).
  const named = ledger.canonicalStore(store)
  if (named === configured) {
    return yield* new OwedForgetRefused({ reason: 'configured', store, configured })
  }
  const entries = yield* ledger.entriesOn(named)
  if (entries.length === 0) {
    const owing = yield* ledger.countsPerStore
    return yield* new OwedForgetRefused({ reason: 'nothing-owed', store, configured, owing })
  }
  const consent = yield* request.confirm(named, entries.length)
  if (consent !== 'yes') {
    return yield* new OwedForgetRefused({
      reason: 'unconfirmed',
      store: named,
      configured,
      interactive: consent === 'no',
    })
  }
  const audit = yield* forgetAuditEntry(named, entries.length)
  const forgotten = yield* ledger.forget(entries, audit)
  return { store: named, forgotten, configured }
})
