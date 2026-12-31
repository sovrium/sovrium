/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data } from 'effect'

/**
 * What answered a request in its handler's place: a deadline (`504`), or the
 * listener's guard (`503`), with the method and the route it answered.
 */
export interface AnsweredInstead {
  readonly method: string
  readonly route: string
  readonly status: number
}

/**
 * The failure a write ends with when a deadline answered its request before
 * the write committed: the transaction rolls back, and a file the write would
 * have stored is never stored.
 *
 * It is no failure of the handler: the caller has its answer already, and the
 * stop is logged once, as a warning, where it happens. Whoever logs or reports
 * a request's failures drops it ({@link isAnsweredRollback}).
 */
export class AnsweredBeforeCommitError extends Data.TaggedError('AnsweredBeforeCommit')<{
  readonly message: string
  readonly answered: AnsweredInstead
}> {
  constructor(answered: AnsweredInstead) {
    super({
      message: `The request was answered ${String(answered.status)} before its write committed`,
      answered,
    })
  }
}

/** How many `cause` links are followed before giving up: a cycle must not hang a log. */
const MAX_CAUSE_DEPTH = 8

/** Whether `error`, or any cause it carries, is a write stopped because its request was answered. */
export const isAnsweredRollback = (error: unknown, depth = 0): boolean => {
  if (typeof error !== 'object' || error === null) return false
  if ((error as { readonly _tag?: unknown })._tag === 'AnsweredBeforeCommit') return true
  if (depth >= MAX_CAUSE_DEPTH) return false
  return isAnsweredRollback((error as { readonly cause?: unknown }).cause, depth + 1)
}

/** The one warning a stopped write is logged with: the request, and what answered it. */
export const answeredRollbackWarning = (answered: AnsweredInstead): string =>
  `[server] a write was stopped before its commit and nothing of it was kept: ${answered.method} ${answered.route} had been answered ${String(answered.status)} in its place`
