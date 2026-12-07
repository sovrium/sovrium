/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  AuthRepository,
  type AuthDatabaseError,
} from '@/application/ports/repositories/auth/auth-repository'
import { logError } from '@/infrastructure/logging/logger'
import type { ActionOutcome } from './shared'
import type { OAuthConnectionRecord } from '@/application/ports/repositories/auth/oauth-connection-repository'
import type { Context } from 'effect'

/**
 * Run a best-effort user mutation through `AuthRepository` (the `unbanUser`
 * handler; `assignRole` and `banUser` write under the last-admin rail, which
 * reports whether the write applied). The column payload stays behind the port
 * instead of travelling as a Drizzle `$inferInsert` patch through the
 * application layer.
 *
 * Yields whether the write applied. A transient DB error degrades to `false`
 * rather than crashing the run (callers have already confirmed the row exists),
 * and the caller records nothing for it.
 */
export const mutateUser = (
  run: (
    repo: Context.Service.Shape<typeof AuthRepository>
  ) => Effect.Effect<void, AuthDatabaseError>
): Effect.Effect<boolean, never, AuthRepository> =>
  Effect.gen(function* () {
    const repo = yield* AuthRepository
    yield* run(repo)
    return true
  }).pipe(
    // The automation run is deliberately not failed by a write that did not
    // apply — but a lifted ban that never landed is a SECURITY-relevant no-op,
    // so it is logged rather than left without a trace.
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[automations] auth mutation did not apply', cause)
      })
    ),
    // effect-swallow: logged above; a write that did not apply is reported as `false`, which records nothing on the audit trail.
    Effect.orElseSucceed(() => false),
    Effect.withSpan('automations.mutate-user')
  )

/**
 * End every connection `userId` gave an OAuth client (an AI client such as
 * Claude), before a ban on the account is lifted: the connections that ended,
 * or `undefined` when it could not be done.
 *
 * The caller then keeps the ban and reports the failure, so the failure is not
 * raised: it is logged with its cause here.
 */
export const endConnectionsBeforeUnban = (
  userId: string
): Effect.Effect<ReadonlyArray<OAuthConnectionRecord> | undefined, never, AuthRepository> =>
  Effect.gen(function* () {
    return yield* (yield* AuthRepository).endUserConnections(userId)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError(
          '[automations] a ban was kept because its OAuth client connections could not be ended',
          cause
        )
      })
    ),
    // effect-swallow: logged above; the caller keeps the ban and answers a failure naming what did not happen instead of raising.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('automations.unban-ending-connections')
  )

/**
 * The outcome of an unban that kept the ban, naming why: the account's state
 * is untouched, so the step can be retried.
 */
export const unbanKept = (userId: string, because: string) =>
  ({
    status: 'failure',
    error: `auth.unbanUser: the ban on '${userId}' was kept, because ${because}`,
  }) as const satisfies ActionOutcome
