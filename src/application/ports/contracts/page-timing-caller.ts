/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a PAGE answer was drawn for, as its `Server-Timing` header needs to know.
 *
 * The header is written by an infrastructure middleware that wraps every
 * request (it owns the per-request timings), but only the route that answers a
 * page knows the answer IS a page, who it was drawn for, and that the page
 * cache has been decided. So the page funnels leave this mark on the request,
 * and the middleware reads it after the answer is built:
 *
 *  - no mark: not a page answer, or a visitor who is not signed in — no header;
 *  - `member`: a signed-in person the console's admin gate does not admit;
 *  - `administrator`: a signed-in person it does admit.
 *
 * The mark travels on the Hono request context, under a key no other code
 * names, so the two sides share a contract and no import.
 */
export type PageTimingCaller = 'member' | 'administrator'

/** The request-context key the mark travels under. */
const PAGE_TIMING_CALLER_KEY = 'sovrium.pageTimingCaller'

/** The two request-context methods the mark needs, whatever the route's `Env`. */
interface MarkableContext {
  readonly set: (key: typeof PAGE_TIMING_CALLER_KEY, value: PageTimingCaller) => void
}
interface ReadableContext {
  readonly get: (key: typeof PAGE_TIMING_CALLER_KEY) => unknown
}

/**
 * Mark this request's answer as a page drawn for `caller`. A visitor who is not
 * signed in is never marked (pass `undefined`): her answer carries no header.
 */
export const markPageTimingCaller = (
  c: MarkableContext,
  caller: PageTimingCaller | undefined
): void => {
  if (caller !== undefined) c.set(PAGE_TIMING_CALLER_KEY, caller)
}

/** The mark this request's answer carries, or `undefined` when it carries none. */
export const pageTimingCallerOf = (c: ReadableContext): PageTimingCaller | undefined => {
  const value = c.get(PAGE_TIMING_CALLER_KEY)
  return value === 'member' || value === 'administrator' ? value : undefined
}
