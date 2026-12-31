/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * {@link RunHistoryJudge} over the ledger of the app's starts. A row is added to
 * it before a server listens and never after, so what the kept configurations
 * say is read once, on the first read of a run that needs it, and kept as long as
 * the server. Its scope is the server's: a new start builds a new one.
 */

import { Effect, Layer, Ref, Semaphore } from 'effect'
import { BootLedgerRepository } from '@/application/ports/repositories/admin/boot-ledger-repository'
import { RunHistoryJudge, type RunJudge } from '@/application/ports/services/run-history-judge'
import { loadKeptReadings } from '@/application/use-cases/automations/kept-readings'
import {
  judgeFrom,
  NOTHING_KEPT,
  type KeptReadings,
} from '@/application/use-cases/automations/run/run-judge'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

export const RunHistoryJudgeLive = Layer.effect(
  RunHistoryJudge,
  Effect.gen(function* () {
    const ledger = yield* BootLedgerRepository
    const kept = yield* Ref.make<KeptReadings | undefined>(undefined)
    // Reads that come together wait for one reading of the ledger.
    const oneAtATime = yield* Semaphore.make(1)
    // One judge per configuration in hand, dropped with it.
    const judges = new WeakMap<App, RunJudge>()

    const load = Effect.gen(function* () {
      const known = yield* Ref.get(kept)
      if (known !== undefined) return known
      const read = yield* loadKeptReadings().pipe(
        Effect.provideService(BootLedgerRepository, ledger)
      )
      yield* Ref.set(kept, read)
      return read
    }).pipe(oneAtATime.withPermits(1))

    const judgeOf = (app: App): Effect.Effect<RunJudge> => {
      const known = judges.get(app)
      if (known !== undefined) return Effect.succeed(known)
      return load.pipe(
        Effect.map((readings) => {
          const judge = judgeFrom(app, readings)
          judges.set(app, judge)
          return judge
        }),
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            logError(
              '[automations] the configurations the app started with could not be read: every run an earlier version recorded hides what started it, until they can',
              cause
            )
          })
        ),
        // effect-swallow: logged above; nothing is kept, so the next read asks the ledger again.
        Effect.orElseSucceed(() => judgeFrom(app, NOTHING_KEPT))
      )
    }
    return { judgeOf }
  })
)
