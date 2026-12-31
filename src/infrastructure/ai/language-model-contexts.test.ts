/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer, Scope } from 'effect'
import * as LanguageModel from 'effect/ai/LanguageModel'
import { makeLanguageModelContexts } from './language-model-contexts'

/** A model layer that counts how often it is built. */
const countingModel = (builds: { count: number }) =>
  Layer.effect(
    LanguageModel.LanguageModel,
    Effect.suspend(() => {
      builds.count += 1
      return LanguageModel.make({
        generateText: () => Effect.succeed([]),
        streamText: () => Effect.die('unused') as never,
      })
    })
  )

describe('makeLanguageModelContexts', () => {
  test('builds one connection once, however many calls ask for it', async () => {
    const builds = { count: 0 }
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const models = makeLanguageModelContexts(yield* Layer.makeMemoMap, yield* Scope.Scope)
          yield* models('ollama:a', () => countingModel(builds))
          yield* models('ollama:a', () => countingModel(builds))
          yield* models('ollama:a', () => countingModel(builds))
        })
      )
    )
    expect(builds.count).toBe(1)
  })

  test('builds each connection of its own', async () => {
    const builds = { count: 0 }
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const models = makeLanguageModelContexts(yield* Layer.makeMemoMap, yield* Scope.Scope)
          yield* models('ollama:a', () => countingModel(builds))
          yield* models('openai:b', () => countingModel(builds))
        })
      )
    )
    expect(builds.count).toBe(2)
  })
})
