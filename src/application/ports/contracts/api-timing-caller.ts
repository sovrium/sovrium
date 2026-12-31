/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether an API answer was built for a caller the request's credential
 * signed in, as its `Server-Timing` header needs to know.
 *
 * The header is written by the admission middleware, which wraps every
 * request but runs before any session is read: it sees only that a credential
 * is PRESENT, which says nothing about whom it signs in. The session
 * extraction of the API (`presentation/api/middleware/auth.ts`) leaves this
 * mark when the auth library resolved a session from the request's cookie or
 * API key, and withdraws it when the key's scope drops that session; the
 * middleware reads it once the answer is built:
 *
 *  - no mark: a visitor, a guest principal the engine made up, or a
 *    credential that resolved to nobody — no header;
 *  - marked: a caller signed in by a valid session or API key.
 *
 * The mark travels on the Hono request context, under a key no other code
 * names, so the two sides share a contract and no import.
 */
const API_TIMING_CALLER_KEY = 'sovrium.apiTimingCaller'

/** The two request-context methods the mark needs, whatever the route's `Env`. */
interface MarkableContext {
  readonly set: (key: typeof API_TIMING_CALLER_KEY, value: boolean) => void
}
interface ReadableContext {
  readonly get: (key: typeof API_TIMING_CALLER_KEY) => unknown
}

/** Mark (or, `false`, unmark) this request's caller as signed in by its credential. */
export const markApiTimingCaller = (c: MarkableContext, signedIn: boolean): void => {
  c.set(API_TIMING_CALLER_KEY, signedIn)
}

/** Whether this request's caller was signed in by its credential. */
export const apiTimingCallerOf = (c: ReadableContext): boolean =>
  c.get(API_TIMING_CALLER_KEY) === true
