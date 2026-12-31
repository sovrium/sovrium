/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit, Fiber, Option } from 'effect'
import { AgentGuard } from '@/application/ports/services/agent-guard'
import { withAgentTaskSlot } from './agent-run-limits'

/** A guard over one in-memory slot count, and the count it moves. */
const slotGuard = (maxHeld: number) => {
  const slots = { held: 0, released: 0 }
  const guard = AgentGuard.of({
    admitAction: () => Effect.undefined,
    checkRateLimit: () => Effect.succeed({ limited: false, retryAfter: 0 }),
    checkActionWindow: () => Effect.succeed(false),
    acquireTaskSlot: () =>
      Effect.sync(() => {
        if (slots.held >= maxHeld) return false
        slots.held += 1
        return true
      }),
    releaseTaskSlot: () =>
      Effect.sync(() => {
        slots.held -= 1
        slots.released += 1
      }),
    reserveTokens: ({ agent, tokens }) => Effect.succeed({ agent, day: '2026-12-06', tokens }),
    settleTokens: () => Effect.void,
  })
  return { slots, guard }
}

const agent = { name: 'invoice-bot', maxConcurrentTasks: 1 }

describe('withAgentTaskSlot', () => {
  test('runs the program inside a slot and gives the slot back', async () => {
    const { slots, guard } = slotGuard(1)
    const ran = await Effect.runPromise(
      withAgentTaskSlot(agent, Effect.succeed('done')).pipe(
        Effect.provideService(AgentGuard, guard)
      )
    )
    expect(Option.getOrUndefined(ran)).toBe('done')
    expect(slots).toEqual({ held: 0, released: 1 })
  })

  test('answers None, runs nothing and releases nothing when every slot is held', async () => {
    const { slots, guard } = slotGuard(0)
    const ran = await Effect.runPromise(
      withAgentTaskSlot(
        agent,
        Effect.sync(() => {
          throw new Error('the program must not run')
        })
      ).pipe(Effect.provideService(AgentGuard, guard))
    )
    expect(Option.isNone(ran)).toBe(true)
    expect(slots).toEqual({ held: 0, released: 0 })
  })

  test('gives the slot back when the program fails', async () => {
    const { slots, guard } = slotGuard(1)
    const exit = await Effect.runPromiseExit(
      withAgentTaskSlot(agent, Effect.fail('provider down')).pipe(
        Effect.provideService(AgentGuard, guard)
      )
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect(slots).toEqual({ held: 0, released: 1 })
  })

  test('gives the slot back when the run is interrupted', async () => {
    const { slots, guard } = slotGuard(1)
    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          withAgentTaskSlot(agent, Effect.never).pipe(Effect.provideService(AgentGuard, guard))
        )
        yield* Effect.yieldNow
        expect(slots.held).toBe(1)
        yield* Fiber.interrupt(fiber)
      })
    )
    expect(slots).toEqual({ held: 0, released: 1 })
  })
})
