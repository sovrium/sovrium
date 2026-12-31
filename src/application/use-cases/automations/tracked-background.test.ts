/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect } from 'effect'
import {
  fencedBy,
  RunWriteFence,
  type RunWriteFenceShape,
} from '@/application/ports/contracts/run-write-fence'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { startInTrackedBackground } from './tracked-background'

/** A promise runner the test never reaches. */
const unusedRunner = () => Promise.reject(new Error('not used'))

/** A bridge that runs the tracked program as it is. */
const BRIDGE = AutomationFiberBridge.of({
  promiseRunner: () => unusedRunner,
  trackBackground: (_kind, program) => program,
})

const FENCE: RunWriteFenceShape = { runId: 'run-7', owner: 'runtime-a', noteLost: () => undefined }

/** The fence the background program saw, started from inside `wrap`. */
const fenceSeenFrom = (wrap: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const seen = yield* Deferred.make<RunWriteFenceShape | undefined>()
      yield* wrap(
        startInTrackedBackground(
          'ai-compute',
          Effect.flatMap(RunWriteFence, (fence) => Deferred.succeed(seen, fence))
        )
      )
      return yield* Deferred.await(seen)
    }).pipe(Effect.provideService(AutomationFiberBridge, BRIDGE))
  )

describe('startInTrackedBackground', () => {
  test('hands the background work none of the fence of the journaled write that started it', async () => {
    expect(await fenceSeenFrom(fencedBy(FENCE))).toBeUndefined()
  })

  test('a program started outside any fenced write sees no fence either', async () => {
    expect(await fenceSeenFrom((effect) => effect)).toBeUndefined()
  })
})
