/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { rememberedForCaller } from '@/application/ports/services/identity-stamp'
import { GUEST_USER_ID, SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { logError } from '@/infrastructure/logging'

/** No attribute: what an account without values, a visitor and a failed read all read as. */
const NONE: Readonly<Record<string, unknown>> = {}

/**
 * The values an administrator set on an account (`auth.attributes`), read
 * fresh on every call so a change applies from the next request. A visitor,
 * the system actor and a read that fails all hold none, which only NARROWS
 * what a rule comparing with an attribute admits (no row).
 */
export const findUserAttributesById = (
  userId: string
): Effect.Effect<Readonly<Record<string, unknown>>, never, AuthRepository> =>
  Effect.gen(function* () {
    if (userId === '' || userId === GUEST_USER_ID || userId === SYSTEM_USER_ID) return NONE
    const repo = yield* AuthRepository
    if (repo.findUserAttributesById === undefined) return NONE
    return yield* rememberedForCaller(
      { kind: 'attributes' },
      userId,
      repo.findUserAttributesById(userId)
    )
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[auth] Account attributes lookup failed; reading them as none', cause, {
          userId,
        })
      )
    ),
    // effect-swallow: an unreadable attribute only NARROWS what passes — a rule comparing with it admits no row.
    Effect.orElseSucceed(() => NONE),
    Effect.withSpan('auth.find-user-attributes-by-id')
  )
