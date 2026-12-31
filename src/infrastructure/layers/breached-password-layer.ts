/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { BreachedPasswordList } from '@/application/ports/services/breached-password-list'
import { BreachedPasswordListLive } from '@/infrastructure/auth/breached-password-list-live'
import { EnvironmentLayer } from '@/infrastructure/layers/server-env-layer'
import { SecurityEventStreamLive } from '@/infrastructure/telemetry/security-events/security-event-stream'
import type { BreachVerdict } from '@/domain/models/app/auth/breached-password-service'

/**
 * Look each password up in the operator's breach list, as
 * `rejectBreachedPasswords` asks of `sovrium seed` before it creates an
 * account: `breached`, `clear`, or `unavailable` (a list that could not be
 * read, which refuses as well). The environment is the process's.
 */
export const lookUpBreachedPasswords = (
  passwords: readonly string[]
): Promise<readonly BreachVerdict[]> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const list = yield* BreachedPasswordList
      return yield* Effect.forEach(passwords, (password) => list.check(process.env, password))
    }).pipe(Effect.provide(BreachedPasswordListLive))
  )

/**
 * Raise `auth.password.breached` once for each of `count` passwords a command
 * refused because the breach list holds them (`sovrium seed`), on the stream
 * the environment names, flushed before this answers. Nothing of a password
 * rides on an event.
 */
export const reportBreachedPasswords = (count: number): Promise<void> =>
  count === 0
    ? Promise.resolve()
    : Effect.runPromise(
        Effect.gen(function* () {
          const list = yield* BreachedPasswordList
          yield* Effect.forEach(Array.from({ length: count }), () => list.reportBreached())
        }).pipe(
          Effect.provide(
            Layer.merge(
              BreachedPasswordListLive,
              SecurityEventStreamLive.pipe(Layer.provide(EnvironmentLayer))
            )
          )
        )
      )
