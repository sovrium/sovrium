/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { collectCauseChain } from './driver-failure'

/** What a write answers once its author's account is gone, whatever the road. */
export const ACCOUNT_GONE_MESSAGE = 'This account no longer exists. Nothing was saved.'

/**
 * A write whose author's account no longer exists: her erasure ended before the
 * write could hold the account, so the whole transaction is undone.
 *
 * Thrown inside the write's transaction, it is carried as the `cause` of the
 * failure each road answers with. The API boundary looks for it there first
 * ({@link accountGoneIn}) and answers `401`: no writer words that answer itself.
 */
export class AccountGoneError extends Error {
  readonly _tag = 'AccountGoneError'

  constructor() {
    super(ACCOUNT_GONE_MESSAGE)
    // eslint-disable-next-line functional/no-expression-statements -- Required for Error subclass
    this.name = 'AccountGoneError'
  }
}

/** Whether `error`, or anything that caused it, is a write whose author's account is gone. */
export const accountGoneIn = (error: unknown): boolean =>
  collectCauseChain(error).some((node) => node instanceof AccountGoneError)
