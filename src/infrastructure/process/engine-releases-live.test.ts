/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { EngineReleases } from '@/application/ports/services/engine-releases'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { makeServerState, ServerState } from '@/infrastructure/server/server-state'
import { EngineReleasesLive } from './engine-releases-live'
import { getSovriumVersionSync } from './version'

const CHECK = {
  checkedAt: Date.UTC(2026, 11, 22, 9, 30),
  status: { level: 'update-available', current: '0.50.0', latest: '0.51.0' },
} as const

/** The service of a server started with `env`, taking over a server that had checked. */
const serviceWith = (env: Readonly<Record<string, string | undefined>>) => {
  const state = makeServerState()
  state.releaseCheck.finding = CHECK
  state.releaseCheck.askedAt = Date.now()
  return Effect.runPromise(
    Effect.gen(function* () {
      const releases = yield* EngineReleases
      // Under a day old: a server that checks asks nothing either.
      yield* releases.checkWhenDue
      return { ...releases, found: yield* releases.lastFinding }
    }).pipe(
      Effect.provide(
        EngineReleasesLive.pipe(
          Layer.provide(
            Layer.mergeAll(Layer.succeed(ServerState, state), Layer.succeed(ProcessEnv, env))
          )
        )
      )
    )
  )
}

describe('EngineReleasesLive', () => {
  test('a server that checks answers what the one it replaces had found', async () => {
    const releases = await serviceWith({ SOVRIUM_UPDATE_CHECK: 'on' })
    expect(releases.found).toEqual(CHECK)
    expect(releases.engineVersion).toBe(getSovriumVersionSync())
  })

  test('with the check off, or the network, it answers the engine version and no check', async () => {
    for (const env of [
      { SOVRIUM_UPDATE_CHECK: 'off' },
      { SOVRIUM_UPDATE_CHECK: 'on', SOVRIUM_DISABLE_NETWORK: '1' },
      // A run from source is a development build, which `auto` leaves quiet.
      {},
    ]) {
      const releases = await serviceWith(env)
      expect(releases.found).toBeUndefined()
      expect(releases.engineVersion).toBe(getSovriumVersionSync())
    }
  })
})
