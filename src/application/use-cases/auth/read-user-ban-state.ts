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

/**
 * Whether an account is banned right now, read before a ban is lifted: an
 * unban ends the account's connections to OAuth clients, and goes on the audit
 * trail, only when it lifts a ban that was there.
 *
 * Yields `true` only for a stored ban (the rule `findUserBanState` applies),
 * `false` for an account that is not banned, and `undefined` when the account
 * does not exist. A state that could not be read FAILS, logged with its cause:
 * the caller then refuses the unban rather than read it as "not banned", which
 * would lift the ban and leave the connections standing, so a retry reads the
 * state again.
 */
export const readUserBannedById = (
  userId: string
): Effect.Effect<boolean | undefined, AuthDatabaseError, AuthRepository> =>
  Effect.gen(function* () {
    const repo = yield* AuthRepository
    const state = yield* repo.findUserBanState(userId)
    return state?.banned
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[auth] could not read the ban state before lifting a ban', cause)
      })
    ),
    Effect.withSpan('auth.read-user-banned-by-id')
  )
