/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One change to an app reads its database several times: the names it holds, the
 * tables it last took, the records a question counts.
 * A database that accepts a connection and never answers makes each reading wait
 * for its whole time limit, so the first one that gets no answer is remembered
 * for the rest of the change, and the others take the database for unread at once.
 * No answer is a reading that never began: one that began and then failed, a count
 * stopped by its own time limit, leaves the database read. The copy of the values
 * a going back needs asks it every time (`dropped-data-copy.ts`).
 *
 * What is remembered lives in the change's own scope ({@link withinOneChange}),
 * never in the process: the config tools serve one long session, and the next
 * change asks the database again. Within a scope that lasts, a request the
 * builder's AI carries out in several changes, it is forgotten after a minute.
 *
 * An `AsyncLocalStorage` for the reason `kept-reads-scope.ts` gives: a change is
 * plain promise code with no fiber of its own. Outside a scope nothing is
 * remembered, and each reading waits for itself.
 */

import { AsyncLocalStorage } from 'node:async_hooks'

/** How long a database that did not answer is taken for unread, within one scope. */
const REMEMBERED_MS = 60_000

/** When each database, by its address, last gave no answer. */
type Unanswered = Map<string, number>

const scope = new AsyncLocalStorage<Unanswered>()

/** Run `work` as one change: a database that does not answer is waited for once. */
export const withinOneChange = <A>(work: () => Promise<A>): Promise<A> =>
  scope.getStore() === undefined ? scope.run(new Map(), work) : work()

/** What the change being made knows of one database. */
export interface DatabaseAnswers {
  /** Whether it gave no answer earlier in this change. */
  readonly isUnanswered: () => boolean
  /** Remember that it gave none. */
  readonly noAnswer: () => void
}

/**
 * What the change being made knows of the database at `address`. Read when a
 * reading is asked for, not when it runs, so it is the caller's change whatever
 * runs in between.
 */
export const answersOf = (address: string): DatabaseAnswers => {
  const unanswered = scope.getStore()
  return {
    isUnanswered: () => {
      const since = unanswered?.get(address)
      return since !== undefined && performance.now() - since < REMEMBERED_MS
    },
    noAnswer: () => {
      unanswered?.set(address, performance.now())
    },
  }
}
