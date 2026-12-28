/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { AuthDatabaseError } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationMemberDatabaseError } from '@/application/ports/repositories/auth/organization-member-repository'
import { SOURCE_RETRY_AFTER_SECONDS } from '@/domain/errors/table-source-error'
import { recordElsewhereSkipped } from '@/infrastructure/database/account-purge-elsewhere'
import {
  erasureFailureAttributes,
  ErasureNotCommitted,
} from '@/infrastructure/database/account-purge-transaction'
import { markWriteStarted } from '@/infrastructure/database/sql/statement-abandonment'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { ElsewhereStepOutcome } from '@/application/ports/services/retention-sweeps'
import type { App } from '@/domain/models/app'
import type { PurgeOutcome } from '@/infrastructure/database/account-purge-rail'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/** What whoever asked for an erasure that failed is told, when nothing of it was kept. */
export const NOTHING_ERASED_MESSAGE =
  'Nothing was erased: the account and its data are as they were. You can ask again.'

/** What she is told when her rows in an outside database could not all be erased first. */
export const ELSEWHERE_UNREACHED_MESSAGE =
  'The account was not erased: rows about this person in another database could not be reached. Ask again in a moment.'

/** What she is told when they were, and the erasure of the account then failed. */
export const ONLY_ELSEWHERE_ERASED_MESSAGE =
  'The account was not erased, but rows about this person in another database were. Ask again to finish.'

/** What a refusal adds when it came after them. */
const ROWS_ELSEWHERE_WENT = 'Rows about this person in another database were already erased.'

/** One erasure at once, as the door that was asked for it runs it. */
export interface ErasureAtOnce {
  readonly userId: string
  readonly app: Pick<App, 'auth' | 'tables'>
  /** Erase her rows in the app's outside tables; see `AuthHookPolicies`. */
  readonly eraseRowsElsewhere: AuthHookPolicies['eraseRowsElsewhere']
  /** Erase the account itself. */
  readonly erase: () => Promise<PurgeOutcome>
  readonly database: DatabaseService
  /** Injectable for a unit test. */
  readonly recordSkipped?: typeof recordElsewhereSkipped
}

/**
 * Stop before the account when the outside step says so: 409 with the last-admin
 * rail's words, met before any outside row was touched, or 503 with
 * `Retry-After` when the outside rows could not all be erased. The log names the
 * connection that failed; the answer does not.
 */
const refuseWithoutRowsElsewhere = (
  userId: string,
  elsewhere: ElsewhereStepOutcome | undefined
): void => {
  if (elsewhere?.status === 'refused')
    throw new APIError('CONFLICT', { message: elsewhere.refusal.message })
  if (elsewhere?.status !== 'deferred') return
  logWarning(
    `[account-purge] an erasure asked for at once was refused: rows in connection '${elsewhere.connection}' (${elsewhere.kind}) could not all be erased; the account was kept, and asking again finishes it`,
    { 'account.id': userId }
  )
  throw new APIError(
    'SERVICE_UNAVAILABLE',
    { message: ELSEWHERE_UNREACHED_MESSAGE },
    { 'Retry-After': String(SOURCE_RETRY_AFTER_SECONDS) }
  )
}

/**
 * Whether the outside step failed before it touched any row: the app's own
 * database could not be read, which it is before the first of them, or the step
 * could not start. Any other failure says nothing of what was erased.
 */
const touchedNothing = (failure: unknown): boolean =>
  failure instanceof AuthDatabaseError ||
  failure instanceof OrganizationMemberDatabaseError ||
  failure instanceof ErasureNotCommitted

/**
 * The 500 of an erasure that changed nothing, its cause logged here and never in
 * the answer: by its class and code, and as `quotable` where it holds no value.
 */
const nothingErased = (userId: string, failure: unknown, quotable?: unknown): APIError => {
  logError(
    '[account-purge] an erasure failed and changed nothing; it can be asked again',
    quotable,
    erasureFailureAttributes(userId, failure)
  )
  return new APIError('INTERNAL_SERVER_ERROR', { message: NOTHING_ERASED_MESSAGE })
}

/**
 * Run the erasure of an account for the request that asked for it, an
 * administrator's removal or the person's own mailed link, and answer how it
 * ended: nothing when the account is gone, whoever erased it; 409 with the
 * last-admin rail's words when it was refused; 503 when her rows in an outside
 * database could not be erased first; 500 when it failed and the database kept
 * the account, or when the app's own database could not be read before anything
 * was touched.
 *
 * Her outside rows go first, while her address still finds them, as in the
 * scheduled erasure. They are not in the account's transaction and cannot be
 * put back, so what can refuse the erasure is asked before them, and a failure
 * after them says that they went.
 *
 * {@link NOTHING_ERASED_MESSAGE} is said only of an erasure known to have
 * committed nothing, anywhere. A failure that may have followed the commit is
 * passed on as it came, since the account may be gone. The cause is logged,
 * without the values it may quote, and never answered.
 *
 * Once asked, the erasure goes to its end, even when a deadline answers its
 * request first or whoever asked has left: stopped after her outside rows, it
 * would leave her account without them. So no log line says what was answered.
 */
export const answerErasure = async (input: ErasureAtOnce): Promise<void> => {
  const { userId, database } = input
  // An outside statement is not one the request's scope sees: the erasure says itself that it began.
  markWriteStarted()
  const elsewhere = await input.eraseRowsElsewhere(userId, input.app).catch((failure: unknown) => {
    // Logged whole: what the step asks the app's own database holds her id and role names alone.
    throw touchedNothing(failure) ? nothingErased(userId, failure, failure) : failure
  })
  refuseWithoutRowsElsewhere(userId, elsewhere)
  const rowsWent = elsewhere?.status === 'erased' && elsewhere.rows
  const outcome = await input.erase().catch((failure: unknown) => {
    if (!(failure instanceof ErasureNotCommitted)) throw failure
    if (!rowsWent) throw nothingErased(userId, failure)
    logError(
      '[account-purge] an erasure failed after the rows in another database were erased; the account was kept, and asking again finishes it',
      undefined,
      erasureFailureAttributes(userId, failure)
    )
    throw new APIError('INTERNAL_SERVER_ERROR', { message: ONLY_ELSEWHERE_ERASED_MESSAGE })
  })
  // The other administrators can go between the first check and the erasure's own.
  if (outcome._tag === 'Refused') {
    const { message } = outcome.refusal
    throw new APIError('CONFLICT', {
      message: rowsWent ? `${message} ${ROWS_ELSEWHERE_WENT}` : message,
    })
  }
  if (elsewhere?.status === 'skipped' && outcome._tag === 'Erased') {
    await (input.recordSkipped ?? recordElsewhereSkipped)(database, userId, elsewhere)
  }
}
