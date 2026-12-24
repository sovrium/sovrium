/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { Effect } from 'effect'
import type { CallerFact, CallerFacts } from '@/application/ports/services/identity-stamp'

/**
 * How a page's drawing reaches what the identity stamp vouched for its reader.
 *
 * A page resolves its reader through the stamp as an API request does
 * (`page-stamped-session.ts`): when the stamp vouches, what was learned about
 * her (her groups, her assignment roles) answers from memory. The session is
 * read from the request's headers, before anything is drawn, and the facts are
 * noted against those headers here; the page route then draws inside a scope
 * holding them, so the renderer's own read of her assignment roles is answered
 * from the same memory. Nothing is noted for a reader the stamp did not vouch
 * for: her reads are live, as before the stamp.
 *
 * Keyed by the request's own `Headers` (so it goes with the request), and an
 * `AsyncLocalStorage` for the reason `kept-reads-scope.ts` gives: the render is
 * plain promise code with no fiber of its own.
 */

/** What the stamp vouched for, per page request. */
const vouched = new WeakMap<Headers, CallerFacts>()

const storage = new AsyncLocalStorage<CallerFacts>()

/** Note that the stamp vouched `facts` for the page request carrying `headers`. */
export const notePageReaderFacts = (headers: Headers, facts: CallerFacts): void => {
  vouched.set(headers, facts)
}

/** What the stamp vouched for the page request carrying `headers`, if anything. */
export const pageReaderFactsOf = (headers: Headers): CallerFacts | undefined => vouched.get(headers)

/** Run `draw` with `facts` as what its reads of the reader answer from. */
export const withPageReaderFacts = <A>(facts: CallerFacts, draw: () => Promise<A>): Promise<A> =>
  storage.run(facts, draw)

/**
 * `read`, answered from what the stamp vouched for the reader of the page being
 * drawn when `userId` is she; `read` itself outside such a draw.
 */
export const rememberedForPageReader = <A, E, R>(
  fact: CallerFact,
  userId: string,
  read: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const facts = storage.getStore()
    return facts === undefined ? read : facts.remember(fact, userId, read)
  })
