/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { InvalidEnvVarError } from '@/application/errors/invalid-env-var-error'
import { BreachedPasswordList } from '@/application/ports/services/breached-password-list'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { rejectsBreachedPasswords } from '@/domain/models/app/auth/breached-password-service'
import { Logger } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/**
 * The boot half of `rejectBreachedPasswords` that needs the list itself (the
 * environment half is `validateBootEnvironment`'s): a breach file that is
 * missing, unreadable or not ordered by hash stops the start, naming the
 * variable. Then the first administrator's password (`AUTH_ADMIN_PASSWORD`)
 * is looked up, and a breached one is WARNED about at every start, never
 * refused: an operator's own setting never locks the first administrator out.
 * The warning names the variable, never the password.
 */
export const checkBreachListAtBoot = (
  app: App
): Effect.Effect<void, InvalidEnvVarError, BreachedPasswordList | Logger> =>
  Effect.gen(function* () {
    if (!rejectsBreachedPasswords(app.auth)) return
    const env = yield* ProcessEnv
    const list = yield* BreachedPasswordList
    const refusal = yield* list.fileRefusal(env)
    if (refusal !== undefined) return yield* Effect.fail(new InvalidEnvVarError(new Error(refusal)))
    const adminPassword = env['AUTH_ADMIN_PASSWORD']
    if (adminPassword === undefined || adminPassword === '') return
    if ((yield* list.check(env, adminPassword)) !== 'breached') return
    const logger = yield* Logger
    yield* logger.warn(
      'AUTH_ADMIN_PASSWORD is in the breach list. The first administrator still signs in with it; change it to a password no breach holds.'
    )
  }).pipe(Effect.withSpan('auth.check-breach-list-at-boot'))
