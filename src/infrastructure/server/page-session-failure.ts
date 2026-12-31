/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { UserSession } from '@/application/ports/contracts/user-session'

/**
 * The kind of a thrown value — its tag or class name — never its message,
 * which may quote the lookup it failed on, and so the credential.
 */
const failureKindOf = (cause: unknown): string => {
  const tag = (cause as { readonly _tag?: unknown } | null)?._tag
  if (typeof tag === 'string') return tag
  return cause instanceof Error ? cause.name : typeof cause
}

const PAGE_SESSION_FAILURE =
  '[AUTH] The page session could not be read; the page is drawn for a visitor'

/** Where a failed page-session read is reported: {@link logWarning}'s signature. */
export type SessionFailureLog = (
  message: string,
  attributes: Readonly<Record<string, string>>
) => void

/**
 * The answer of a session read that failed: no session. The page is drawn for
 * a visitor and reads as one, so nothing is kept for its reads; the failure is
 * logged first, by its kind only.
 */
export const answeredAsVisitor = (
  read: {
    readonly resolved: WeakMap<Headers, UserSession>
    readonly headers: Headers
    readonly log: SessionFailureLog
  },
  cause: unknown
): undefined => {
  read.resolved.delete(read.headers)
  read.log(PAGE_SESSION_FAILURE, { failure: failureKindOf(cause) })
  return undefined
}
