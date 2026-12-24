/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  openStatementScope,
  runInStatementScope,
  servedScope,
  stopReasonOf,
  stopStatements,
  underNoScope,
} from './statement-abandonment'

/**
 * Work several requests wait on (a first catalog probe its concurrent readers
 * share): it runs under a scope of its own, abandoned only once EVERY request
 * waiting on it was, for the reason the last one was. A waiter outside any
 * request, or one that has begun to write, needs the answer: the work is then
 * never stopped. Once abandoned it takes no new waiter: whoever comes after
 * starts it again.
 */
export interface SharedStatementWork {
  /** Count the request being served among those waiting on the work. */
  readonly join: () => void
  /** Run `body`, the work, under its shared scope. */
  readonly run: <A>(body: () => A) => A
  /** Whether every request waiting on the work was abandoned. */
  readonly abandoned: () => boolean
}

/** A {@link SharedStatementWork}, with no waiter yet. */
export const sharedStatementWork = (): SharedStatementWork => {
  const shared = underNoScope(() => openStatementScope({ readRequest: true, deadlineStops: true }))
  const waiting = { live: 0, needed: false }
  const join = (): void => {
    const scope = servedScope()
    if (scope === undefined || scope.writeStarted) {
      waiting.needed = true
      return
    }
    waiting.live += 1
    const leave = (): void => {
      waiting.live -= 1
      const reason = stopReasonOf(scope)
      if (waiting.live > 0 || waiting.needed || reason === undefined || scope.writeStarted) return
      stopStatements(shared, reason)
    }
    if (scope.statements.signal.aborted) leave()
    else scope.statements.signal.addEventListener('abort', leave, { once: true })
  }
  return {
    join,
    run: (body) => runInStatementScope(shared, body),
    abandoned: () => shared.statements.signal.aborted,
  }
}
