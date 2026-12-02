/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data } from 'effect'

/**
 * The failure a handler's read of its request body ends with once the
 * request was decided (answered, cut by the idle guard, or closed by its
 * caller) and the listener let the rest of the body go.
 *
 * It is no failure of the handler: the request has its answer already, and the
 * cut, if there was one, left its own one warning and one event. Whoever logs
 * or reports a request's failures drops it ({@link isReleasedBodyFailure}).
 */
export class RequestBodyReleasedError extends Data.TaggedError('RequestBodyReleased')<{
  readonly message: string
}> {
  constructor() {
    super({ message: 'The request was already answered; the rest of its body was not read' })
  }
}

/** How many `cause` links are followed before giving up: a cycle must not hang a log. */
const MAX_CAUSE_DEPTH = 8

/** Whether `error`, or any cause it carries, is a body let go once its request was decided. */
export const isReleasedBodyFailure = (error: unknown, depth = 0): boolean => {
  if (typeof error !== 'object' || error === null) return false
  if ((error as { readonly _tag?: unknown })._tag === 'RequestBodyReleased') return true
  if (depth >= MAX_CAUSE_DEPTH) return false
  return isReleasedBodyFailure((error as { readonly cause?: unknown }).cause, depth + 1)
}
