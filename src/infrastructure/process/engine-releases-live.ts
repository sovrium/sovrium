/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { EngineReleases } from '@/application/ports/services/engine-releases'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { upgradeInstructionFor } from '@/domain/kernel/identity/install-method'
import { ServerState } from '@/infrastructure/server/server-state'
import {
  recallKeptRelease,
  releaseCheckSeams,
  releaseChecksRun,
  runReleaseCheck,
} from './release-check'
import { getSovriumVersionSync } from './version'

/**
 * Live `EngineReleases`: the release checks of ONE server, remembered in its
 * own state (`server-state.ts`), so a `--watch` restart carries them over and
 * two servers in one process never share them.
 *
 * Whether this server checks is decided once, as its runtime is built. Where
 * it does not, `checkWhenDue` does nothing and `lastFinding` answers nothing, a
 * result carried over from a server that did check included.
 *
 * Where it does, what an earlier start kept is read from its local file as the
 * runtime is built, before the server binds: the first request, and the weekly
 * summary a boot catches up, already know a kept alert. Nothing is asked here.
 */
export const EngineReleasesLive = Layer.effect(
  EngineReleases,
  Effect.gen(function* () {
    const { releaseCheck } = yield* ServerState
    const seams = releaseCheckSeams(yield* ProcessEnv)
    const engineVersion = getSovriumVersionSync()
    const upgradeCommand = upgradeInstructionFor(seams.installMethod)
    if (!releaseChecksRun(seams)) {
      return {
        engineVersion,
        upgradeCommand,
        lastFinding: Effect.undefined,
        checkWhenDue: Effect.void,
      }
    }
    // effect-promise: total -- `recallKeptRelease` logs and absorbs a file it cannot read, so its promise never rejects.
    yield* Effect.promise(() => recallKeptRelease(releaseCheck, engineVersion, seams))
    return {
      engineVersion,
      upgradeCommand,
      lastFinding: Effect.sync(() => releaseCheck.finding),
      // effect-promise: total -- `runReleaseCheck` logs and absorbs every failure, so its promise never rejects.
      checkWhenDue: Effect.promise(() => runReleaseCheck(releaseCheck, engineVersion, seams)),
    }
  })
)
