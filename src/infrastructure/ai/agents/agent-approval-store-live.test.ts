/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { buildApprovalRecord } from '@/domain/models/app/agents/approval-record-service'
import { AgentApprovalStoreLive } from './agent-approval-store-live'
import type { Agent } from '@/domain/models/app/agents/agent'

const agent = { name: 'store-cas-clerk', role: 'member' } as unknown as Agent

const run = <A>(program: Effect.Effect<A, never, AgentApprovalStore>): Promise<A> =>
  Effect.runPromise(Effect.provide(program, AgentApprovalStoreLive))

const openPending = (id: string, nowMs = Date.now()) =>
  run(
    Effect.flatMap(Effect.service(AgentApprovalStore), (store) =>
      store.open(
        buildApprovalRecord({
          id,
          nowMs,
          agent,
          action: 'record.create',
          payload: { action: 'record.create', table: 'expenses' },
          requestedById: undefined,
        })
      )
    )
  )

const decide = (id: string, status: 'approved' | 'rejected') =>
  run(Effect.flatMap(Effect.service(AgentApprovalStore), (store) => store.decide(id, { status })))

describe('AgentApprovalStoreLive.decide', () => {
  test('decides a pending approval once: a second decision finds none', async () => {
    await openPending('cas-once')
    const first = await decide('cas-once', 'approved')
    const second = await decide('cas-once', 'rejected')
    expect(Option.map(first, (record) => record.status)).toEqual(Option.some('approved'))
    expect(Option.isNone(second)).toBe(true)
  })

  test('two decisions at the same instant record exactly one', async () => {
    await openPending('cas-race')
    const outcomes = await Promise.all([
      decide('cas-race', 'approved'),
      decide('cas-race', 'approved'),
    ])
    expect(outcomes.filter(Option.isSome)).toHaveLength(1)
  })

  test('an unknown or expired approval takes no decision', async () => {
    await openPending('cas-expired', Date.now() - 2 * 3600 * 1000)
    expect(Option.isNone(await decide('cas-expired', 'approved'))).toBe(true)
    expect(Option.isNone(await decide('cas-unknown', 'approved'))).toBe(true)
  })
})
