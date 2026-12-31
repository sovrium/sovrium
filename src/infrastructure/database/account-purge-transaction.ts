/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { driverErrorCodeOf, findViolatedIndexName } from '@/domain/errors/driver-failure'
import { transactionConflictOf } from '@/domain/errors/transaction-conflict-error'
import { logWarning } from '@/infrastructure/logging/logger'
import type { ErasureSeams } from './account-purge-objects'
import type { PortableTx } from '@/infrastructure/database'
import type { LogAttributes } from '@/infrastructure/telemetry/telemetry-sink'

/**
 * The transaction an erasure runs in (`purgeAccount` in `account-purge.ts`): run
 * again on a conflict, and when it fails, whether the database is known to have
 * kept everything and what a log line may say of why.
 */

/** How many times an erasure is run before a conflict reaches the caller. */
const ERASURE_ATTEMPTS = 3

/** The pause before the next attempt, multiplied by the attempts already made. */
const ERASURE_RETRY_BACKOFF_MS = 25

/**
 * An erasure that failed, its transaction undone: the account and everything of
 * hers are as they were, and it can be asked again. `cause` is what stopped it;
 * it may quote a value the database refused, so it is never shown to anyone.
 */
export class ErasureNotCommitted extends Error {
  override readonly name = 'ErasureNotCommitted'

  constructor(cause: unknown) {
    super('The erasure failed and nothing was erased', { cause })
  }
}

/**
 * What PostgreSQL, or a pooler before it, says when a connection was lost (class `08`), a
 * statement's end is not known (`40003`) or the server was stopped (`57P01` to `57P03`).
 */
const LEFT_UNKNOWN = /^(?:08...|40003|57P0[123])$/

/**
 * Whether an erasure that failed with `cause` committed nothing. One that failed
 * before its commit did not. One that failed at it (`atCommit`) did not when the
 * database answered with a refusal, which undoes the transaction; when the
 * connection was lost instead, nobody knows whether the commit went through.
 */
export const committedNothing = (cause: unknown, atCommit: boolean): boolean => {
  const code = driverErrorCodeOf(cause)
  return !atCommit || (code !== undefined && !LEFT_UNKNOWN.test(code))
}

/**
 * What the log line of a failed erasure says of its cause: the account it was for,
 * and the cause's error class, database code and constraint name. Never the
 * cause's message, nor the cause turned into text: the query wrapper's message
 * quotes the failed statement and every value bound to it (an address, a field
 * value), and the database's detail quotes the key values.
 */
export const erasureFailureAttributes = (userId: string, failure: unknown): LogAttributes => {
  const cause = failure instanceof ErasureNotCommitted ? failure.cause : failure
  return {
    'account.id': userId,
    'error.class': cause instanceof Error ? cause.name : typeof cause,
    'db.error_code': driverErrorCodeOf(cause) ?? 'none',
    // The name the engine gave the constraint (PostgreSQL hands over any one's), never a value.
    'db.constraint': findViolatedIndexName(cause) ?? 'none',
  }
}

/** Run `erase` once in its transaction, a failure that committed nothing being told as one. */
async function runErasureOnce<T>(
  inTransaction: ErasureSeams['inTransaction'],
  erase: (tx: Readonly<PortableTx>) => Promise<T>
): Promise<T> {
  let atCommit = false
  try {
    return await inTransaction(async (tx) => {
      const ended = await erase(tx)
      atCommit = true
      return ended
    })
  } catch (cause) {
    throw committedNothing(cause, atCommit) ? new ErasureNotCommitted(cause) : cause
  }
}

/**
 * Run the erasure's transaction, and run it again when the database aborted it
 * on a conflict with a concurrent write — her own, still in flight while she is
 * erased. Nothing was committed by the aborted attempt, so the next one starts
 * from the same rows. Any other failure, and a conflict on the last attempt,
 * reaches the caller: as {@link ErasureNotCommitted} when nothing was erased.
 */
export async function runErasureTransaction<T>(
  userId: string,
  inTransaction: ErasureSeams['inTransaction'],
  erase: (tx: Readonly<PortableTx>) => Promise<T>,
  attempt = 1
): Promise<T> {
  try {
    return await runErasureOnce(inTransaction, erase)
  } catch (error) {
    const sqlState = transactionConflictOf(error)
    if (sqlState === undefined || attempt >= ERASURE_ATTEMPTS) throw error
    logWarning(`[account-purge] Erasure of ${userId} met a concurrent write; running it again`, {
      attempt: String(attempt),
      sqlState,
    })
    await Bun.sleep(ERASURE_RETRY_BACKOFF_MS * attempt)
    return runErasureTransaction(userId, inTransaction, erase, attempt + 1)
  }
}
