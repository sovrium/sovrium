/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one pass over the deletes owed on a store did (`owed-deletes.ts`), and
 * the lines it logs: a count and the store's error code, never a key.
 */

import { isUnknownLocationStore, providerOfStore } from '@/domain/kernel/identity/store-identity'

/** The deletes owed on one store other than the configured one. */
export interface OwedElsewhere {
  /** The store's identity: its provider and location, never a credential. */
  readonly store: string
  readonly owed: number
}

/** What one pass over owed keys did: how many were cleared, how many stay owed. */
export interface OwedDeletesOutcome {
  readonly cleared: number
  /** The configured store's deletes still owed after the pass, those that wait included. */
  readonly owed: number
  /** Of {@link owed}, the deletes not attempted because their time has not come. */
  readonly waiting: number
  /** The store's error for the first key still owed, as `storeErrorLabel` names it. */
  readonly error?: string
  /** The deletes owed on other stores, which this pass did not attempt. */
  readonly elsewhere: readonly OwedElsewhere[]
}

/** Every delete the outcome leaves owed, on this store and on the others. */
export const totalOwed = (outcome: OwedDeletesOutcome): number =>
  outcome.elsewhere.reduce((sum, other) => sum + other.owed, outcome.owed)

/**
 * The line for deletes owed on another store. A named store is carried out
 * once it is configured again; an `<provider>:unknown-location` identity
 * matches no configuration, so its deletes are left to the operator.
 */
const elsewhereLine = ({ store, owed }: { readonly store: string; readonly owed: number }) =>
  isUnknownLocationStore(store)
    ? `[storage] ${String(owed)} stored object(s) owed a delete on a ${providerOfStore(store)} store this server can no longer reach (${store}); they are not carried out automatically: delete them from that store yourself`
    : `[storage] ${String(owed)} stored object(s) owed a delete on another store (${store}); they are carried out once that store is configured again`

/** The lines a pass logs: the configured store's refusals, then each other store's count. */
export const logOutcome = (outcome: OwedDeletesOutcome, log: (message: string) => void): void => {
  const refused = outcome.owed - outcome.waiting
  if (refused > 0) {
    log(
      `[storage] ${String(refused)} stored object(s) still owed a delete (${outcome.error ?? 'unknown error'}); the next sweep retries them`
    )
  }
  if (outcome.waiting > 0) {
    log(
      `[storage] ${String(outcome.waiting)} stored object(s) owed a delete wait for an upload that timed out, whose request may still arrive; a sweep carries them out once the wait is over`
    )
  }
  outcome.elsewhere.forEach((other) => log(elsewhereLine(other)))
}
