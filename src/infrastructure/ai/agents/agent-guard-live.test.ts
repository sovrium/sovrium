/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  AiAgentDailyUsageDatabaseError,
  AiAgentDailyUsageRepository,
} from '@/application/ports/repositories/ai/ai-agent-daily-usage-repository'
import { AgentGuard } from '@/application/ports/services/agent-guard'
import { AgentGuardOverUsage } from './agent-guard-live'

/**
 * The agent's day as the guard keeps it: a reservation that does not fit or
 * cannot be written refuses the call, and a settlement that cannot be written
 * leaves the reservation counted, so the day never stops growing.
 */

/** A day held in memory, whose writes can be made to fail. */
const fakeUsage = (options: { failReserve?: boolean; failAdd?: boolean } = {}) => {
  const day = { tokens: 0 }
  const layer = Layer.succeed(AiAgentDailyUsageRepository, {
    spent: () => Effect.succeed(day.tokens),
    reserve: ({ tokens, max }) =>
      options.failReserve === true
        ? Effect.fail(new AiAgentDailyUsageDatabaseError({ cause: 'down' }))
        : Effect.sync(() => {
            if (day.tokens + tokens > max) return false
            day.tokens += tokens
            return true
          }),
    add: ({ tokens }) =>
      options.failAdd === true
        ? Effect.fail(new AiAgentDailyUsageDatabaseError({ cause: 'down' }))
        : Effect.sync(() => {
            day.tokens += tokens
          }),
  })
  return { day, layer: AgentGuardOverUsage.pipe(Layer.provide(layer)) }
}

const reserve = (tokens: number, maxTokensPerDay: number) =>
  Effect.flatMap(AgentGuard, (guard) =>
    guard.reserveTokens({ agent: 'kit-rush', maxTokensPerDay, tokens })
  )

describe('AgentGuardLive and the agent day', () => {
  test('a settlement replaces the estimate by the cost, once', async () => {
    const { day, layer } = fakeUsage()
    await Effect.runPromise(
      Effect.flatMap(reserve(1200, 3000), (reservation) =>
        Effect.flatMap(AgentGuard, (guard) => guard.settleTokens(reservation, 950))
      ).pipe(Effect.provide(layer))
    )
    expect(day.tokens).toBe(950)
  })

  test('a reservation that does not fit refuses the call with the budget sentence', async () => {
    const { day, layer } = fakeUsage()
    const exit = await Effect.runPromiseExit(reserve(1003, 100).pipe(Effect.provide(layer)))
    expect(JSON.stringify(exit)).toContain("Daily token budget exhausted for agent 'kit-rush'.")
    expect(day.tokens).toBe(0)
  })

  test('a day that cannot be written refuses the call as unreadable', async () => {
    const { layer } = fakeUsage({ failReserve: true })
    const exit = await Effect.runPromiseExit(reserve(1000, 3000).pipe(Effect.provide(layer)))
    expect(JSON.stringify(exit)).toContain('budget-unreadable')
  })

  test('a settlement that cannot be written leaves the reservation counted', async () => {
    const { day, layer } = fakeUsage({ failAdd: true })
    await Effect.runPromise(
      Effect.flatMap(reserve(1200, 3000), (reservation) =>
        Effect.flatMap(AgentGuard, (guard) => guard.settleTokens(reservation, 100))
      ).pipe(Effect.provide(layer))
    )
    expect(day.tokens).toBe(1200)
  })
})
