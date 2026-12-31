/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The state of the console's connection callback: read, judged against the
 * connection and the operator who opened it, and only then consumed, so a
 * state presented by someone else stays usable by the one who opened it.
 */

import { Data, Effect } from 'effect'
import {
  OAuthStateStore,
  type OAuthStateEntry,
} from '@/application/ports/services/oauth-state-store'
import { logError } from '@/infrastructure/logging/logger'
import { requestLogAttributes } from '@/presentation/api/runtime/context-helpers'
import { actionError } from './connection-action-errors'
import type { Context } from 'hono'

/** The state store did not answer. */
class AdminCallbackStateError extends Data.TaggedError('AdminCallbackStateError')<{
  readonly operation: string
  readonly cause: unknown
}> {}

/** One call to the state store, its failure answered `500` and logged with `operation`. */
const onStateStore = <A>(
  c: Context,
  operation: 'state.read' | 'state.consume',
  call: Effect.Effect<A, unknown>
): Effect.Effect<{ readonly value: A } | { readonly response: Response }> =>
  Effect.gen(function* () {
    const result = yield* Effect.result(
      call.pipe(Effect.mapError((cause) => new AdminCallbackStateError({ operation, cause })))
    )
    if (result._tag === 'Success') return { value: result.success }
    logError(`[admin] connection callback ${operation} failed`, result.failure, {
      ...requestLogAttributes(c),
    })
    return { response: actionError(c, 500, 'state_consume_failed') }
  })

/**
 * Read the callback state, judge it, then consume it (CSRF / replay
 * protection), binding it to the operator who opened it. Returns the matched
 * entry or a Response: 400 for a forged, mismatched or replayed state, refused
 * BEFORE any /token POST. A state presented by another operator is judged
 * before it is consumed, so it stays usable by the one who opened it.
 */
export const consumeCallbackState = (
  c: Context,
  inputs: { readonly name: string; readonly state: string },
  userId: string
): Effect.Effect<OAuthStateEntry | { readonly response: Response }, never, OAuthStateStore> =>
  Effect.gen(function* () {
    const store = yield* OAuthStateStore
    const read = yield* onStateStore(c, 'state.read', store.read(inputs.state))
    if ('response' in read) return { response: read.response }
    const entry = read.value
    // Unknown/expired state OR a state issued for a different connection → 400.
    if (entry === undefined || entry.connectionName !== inputs.name) {
      return { response: actionError(c, 400, 'invalid_state_or_mismatch') }
    }
    // Defense-in-depth: bind the state to the operator who issued it.
    if (entry.userId !== userId) {
      return { response: actionError(c, 400, 'state_user_mismatch') }
    }
    const consumed = yield* onStateStore(c, 'state.consume', store.consume(inputs.state))
    if ('response' in consumed) return { response: consumed.response }
    // Redeemed meanwhile by another request of the same operator: a replay.
    if (consumed.value === undefined) {
      return { response: actionError(c, 400, 'invalid_state_or_mismatch') }
    }
    return consumed.value
  })
