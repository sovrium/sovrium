/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Cause, Effect, Exit, Fiber } from 'effect'
import { withRunner } from './derived-index-runner'

describe('withRunner on PostgreSQL', () => {
  test('a statement still waiting for its connection ends with its interruption, and raises nothing in the process', async () => {
    // A listener that accepts and never answers: the statement waits for its connection.
    const silent = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => {} } })
    const raised: unknown[] = []
    const onRaised = (error: unknown) => void raised.push(error)
    process.on('uncaughtException', onRaised)
    try {
      const exit = await Effect.runPromise(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            withRunner(
              { dialect: 'postgres', databaseUrl: `postgres://u:p@127.0.0.1:${silent.port}/d` },
              (run) => Effect.tryPromise((signal) => run('SELECT 1', [], signal))
            )
          )
          yield* Effect.sleep('50 millis')
          yield* Fiber.interrupt(fiber)
          yield* Effect.sleep('50 millis')
          return yield* Fiber.await(fiber)
        })
      )
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(raised).toEqual([])
    } finally {
      process.off('uncaughtException', onRaised)
      silent.stop(true)
    }
  })
})
