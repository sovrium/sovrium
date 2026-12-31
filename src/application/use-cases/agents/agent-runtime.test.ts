/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  AiActivityLogRepository,
  type AiActivityLogRow,
} from '@/application/ports/repositories/ai/ai-activity-log-repository'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { AgentGuard, type AgentGuardRefusal } from '@/application/ports/services/agent-guard'
import {
  AgentCallRefused,
  AiService,
  type ChatInput,
  type ChatReply,
} from '@/application/ports/services/ai-service'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { EmbeddedManual } from '@/application/ports/services/embedded-manual'
import { McpClient } from '@/application/ports/services/mcp-client'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import {
  buildApprovalRecord,
  type ApprovalRecord,
} from '@/domain/models/app/agents/approval-record-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { RESUMED_RUN_FAILED_ACTION, resumeApprovedTurn } from './agent-approval-resume'
import { runAgentTurnToEnd, type AgentTurnSpec } from './agent-runtime'
import type { Agent } from '@/domain/models/app/agents/agent'

/**
 * Every road that runs an agent asks the model through the runtime, and the
 * runtime asks nothing the agent's day has not admitted: a cron firing, a run
 * resumed by an approval and a regenerated message all run here, so a guard
 * that refuses means no model call on any of them.
 */

const agent = {
  name: 'kit-rush',
  role: 'member',
  systemPrompt: 'You tell members which equipment kits are free.',
  limits: { maxTokensPerDay: 3000 },
} as unknown as Agent

const lookupCall: ChatReply = {
  content: '',
  model: 'test-model',
  toolCalls: [{ id: 'call-1', name: 'lookup_kits', arguments: {} }],
  usage: { inputTokens: 40, outputTokens: 10, totalTokens: 50 },
}
const answer: ChatReply = {
  content: 'Kit D-14 is free on Friday.',
  model: 'test-model',
  usage: { inputTokens: 60, outputTokens: 12, totalTokens: 72 },
}

/** An action runner that answers every action done, running nothing. */
const runNothing = () => Effect.succeed({ ok: true as const, output: {} })

/** A request the store keeps for a held `lookup_kits` call. */
const heldRecord = (id: string) => ({
  ...buildApprovalRecord({
    id,
    nowMs: 0,
    agent: { name: 'kit-rush', role: 'member', systemPrompt: 'x' } as unknown as Agent,
    action: 'lookup_kits',
    payload: { action: 'lookup_kits' },
    requestedById: undefined,
    origin: { kind: 'schedule' },
  }),
})

/** The guard admits every action. */
const admitted: AgentGuardRefusal | undefined = undefined

/** A guard that admits the first `admitting` calls of the day, then refuses. */
const guardAdmitting = (admitting: number) => {
  const reservations: number[] = []
  return {
    reservations,
    guard: AgentGuard.of({
      admitAction: () => Effect.succeed(admitted),
      checkRateLimit: () => Effect.succeed({ limited: false, retryAfter: 0 }),
      checkActionWindow: () => Effect.succeed(false),
      acquireTaskSlot: () => Effect.succeed(true),
      releaseTaskSlot: () => Effect.void,
      reserveTokens: ({ agent: name, tokens }) =>
        reservations.length >= admitting
          ? Effect.fail(
              new AgentCallRefused({
                agent: name,
                reason: 'budget-exhausted',
                message: `Daily token budget exhausted for agent '${name}'.`,
              })
            )
          : Effect.sync(() => {
              reservations.push(tokens)
              return { agent: name, day: '2026-11-12', tokens }
            }),
      settleTokens: () => Effect.void,
    }),
  }
}

/** A provider answering `replies` in order, and the requests it received. */
const scriptedAi = (replies: readonly ChatReply[]) => {
  const asked: ChatInput[] = []
  return {
    asked,
    ai: {
      chat: (input: ChatInput) =>
        Effect.sync(() => {
          asked.push(input)
          return replies[asked.length - 1] ?? answer
        }),
    } as unknown as AiService['Service'],
  }
}

const turn: AgentTurnSpec<never> = {
  surface: 'schedule',
  caller: undefined,
  setGoingBy: undefined,
  agent,
  app: undefined,
  tools: {
    runAction: () => Effect.succeed({ ok: false, error: 'no actions' }),
    runOther: () => Effect.succeed({ content: 'D-14 is free.', denied: false }),
  },
  messages: [
    { role: 'system', content: agent.systemPrompt },
    { role: 'user', content: 'List the kits due back this week.' },
  ],
  toolDefinitions: [],
  maxSteps: 5,
}

/** Lena, who approves the held calls below. */
const approver = {
  id: 'lena',
  role: 'member',
  signInMethod: undefined,
}

/** The services a turn reads. */
type TurnServices =
  | AgentGuard
  | AiService
  | McpClient
  | EmbeddedManual
  | ApprovalRepository
  | AiActivityLogRepository
  | AgentApprovalStore
  | OrganizationBoundary
  | AutomationFiberBridge
  | TemplateEngine

/** Provide the services a turn reads, with the given guard and provider. */
const provided = <A, E>(
  program: Effect.Effect<A, E, TurnServices>,
  guard: AgentGuard['Service'],
  ai: AiService['Service'],
  {
    store = {},
    activity = {},
    rows = {},
  }: {
    readonly store?: Partial<AgentApprovalStore['Service']>
    readonly activity?: Partial<AiActivityLogRepository['Service']>
    readonly rows?: Partial<ApprovalRepository['Service']>
  } = {}
): Effect.Effect<A, E> =>
  program.pipe(
    withinReach(NEUTRAL_REACH),
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(AgentGuard, guard),
        Layer.succeed(AiService, ai),
        Layer.succeed(McpClient, {} as McpClient['Service']),
        Layer.succeed(AutomationFiberBridge, {} as AutomationFiberBridge['Service']),
        Layer.succeed(TemplateEngine, {} as TemplateEngine['Service']),
        Layer.succeed(EmbeddedManual, {} as EmbeddedManual['Service']),
        Layer.succeed(ApprovalRepository, rows as ApprovalRepository['Service']),
        Layer.succeed(AiActivityLogRepository, activity as AiActivityLogRepository['Service']),
        Layer.succeed(AgentApprovalStore, store as AgentApprovalStore['Service'])
      )
    )
  )

/** The activity of a run Lena resumed and the day refused, `accounts` being those there as it ends. */
const refusedRunRows = async (accounts: ReadonlyMap<string, { readonly email: string }>) => {
  const { guard } = guardAdmitting(0)
  const { ai, asked } = scriptedAi([answer])
  const rows: AiActivityLogRow[] = []
  await Effect.runPromise(
    provided(
      resumeApprovedTurn({
        record: heldRecord('approval-2'),
        agent,
        app: {} as never,
        approver,
        runActionFor: () => runNothing,
      }),
      guard,
      ai,
      {
        store: {
          takeContinuation: () =>
            Effect.succeedSome({
              call: { id: 'call-1', name: 'lookup_kits', arguments: {} },
              surface: 'chat',
              caller: undefined,
              messages: turn.messages,
              tools: [],
              remainingSteps: 3,
            }),
        } as unknown as Partial<AgentApprovalStore['Service']>,
        activity: { append: (row) => Effect.sync(() => void rows.push(row)) },
        rows: { lookupUserIdentities: () => Effect.succeed(accounts) } as unknown as Partial<
          ApprovalRepository['Service']
        >,
      }
    )
  )
  expect(asked).toHaveLength(0)
  return rows
}

describe('the agent runtime and the agent day', () => {
  test('a first call the day refuses fails the turn, and the model is never asked', async () => {
    const { guard } = guardAdmitting(0)
    const { ai, asked } = scriptedAi([answer])
    const exit = await Effect.runPromiseExit(provided(runAgentTurnToEnd(turn), guard, ai))
    expect(JSON.stringify(exit)).toContain("Daily token budget exhausted for agent 'kit-rush'.")
    expect(asked).toHaveLength(0)
  })

  test('a later call the day refuses ends the turn with the refusal, the earlier work kept', async () => {
    const { guard, reservations } = guardAdmitting(1)
    const { ai, asked } = scriptedAi([lookupCall, answer])
    const result = await Effect.runPromise(
      provided(
        runAgentTurnToEnd({
          ...turn,
          toolDefinitions: [
            {
              type: 'function',
              function: { name: 'lookup_kits', description: 'Kits', parameters: {} },
            },
          ],
        }),
        guard,
        ai
      )
    )
    expect(asked).toHaveLength(1)
    expect(reservations).toHaveLength(1)
    expect(result.toolResults.map((call) => call.name)).toEqual(['lookup_kits'])
    expect(result.finishReason).toBe('error')
    expect(result.refused?.message).toBe("Daily token budget exhausted for agent 'kit-rush'.")
  })

  test('a run resumed by an approval asks the gate before the model', async () => {
    const { guard } = guardAdmitting(0)
    const { ai, asked } = scriptedAi([answer])
    const execution = await Effect.runPromise(
      provided(
        resumeApprovedTurn({
          record: heldRecord('approval-1'),
          agent,
          app: {} as never,
          approver,
          runActionFor: () => runNothing,
        }),
        guard,
        ai,
        {
          store: {
            takeContinuation: () =>
              Effect.succeedSome({
                call: { id: 'call-1', name: 'lookup_kits', arguments: {} },
                surface: 'schedule',
                caller: undefined,
                messages: turn.messages,
                tools: [],
                remainingSteps: 3,
              }),
          } as unknown as Partial<AgentApprovalStore['Service']>,
        }
      )
    )
    expect(execution.outcome).toMatch(/^(succeeded|failed)$/)
    expect(asked).toHaveLength(0)
  })
  test('a resumed run the day refuses is recorded failed in the agent activity', async () => {
    const lena = { email: 'lena@kit-library.example', name: 'Lena' }
    expect(await refusedRunRows(new Map([['lena', lena]]))).toEqual([
      {
        actorType: 'agent',
        actorName: 'kit-rush',
        action: RESUMED_RUN_FAILED_ACTION,
        userEmail: 'lena@kit-library.example',
        surface: 'chat',
      },
    ])
  })

  test('and names nobody once the account of whoever approved it is gone', async () => {
    expect(await refusedRunRows(new Map())).toEqual([
      {
        actorType: 'agent',
        actorName: 'kit-rush',
        action: RESUMED_RUN_FAILED_ACTION,
        surface: 'chat',
      },
    ])
  })

  test('a call held again after an approval still names the run the first one came from', async () => {
    const origin = { kind: 'automation', runId: 'run-7', automation: 'nightly-kits' } as const
    const create = {
      id: 'call-2',
      name: 'record.create',
      arguments: { table: 'kits', fields: { name: 'D-15' } },
    }
    const holding = {
      ...agent,
      tools: { tables: ['kits'], actions: ['record.create'] },
      approval: { mode: 'all' },
    } as unknown as Agent
    const { guard } = guardAdmitting(5)
    const { ai } = scriptedAi([{ ...answer, toolCalls: [create] }])
    const opened: ApprovalRecord[] = []
    const mirrored: unknown[] = []
    await Effect.runPromise(
      provided(
        resumeApprovedTurn({
          record: { ...heldRecord('approval-3'), action: 'record.create', origin },
          agent: holding,
          app: { name: 'kits', tables: [{ id: 1, name: 'kits', fields: [] }] } as never,
          approver,
          runActionFor: () => runNothing,
        }),
        guard,
        ai,
        {
          store: {
            takeContinuation: () =>
              Effect.succeedSome({
                call: { ...create, id: 'call-1' },
                surface: 'automation',
                caller: undefined,
                messages: turn.messages,
                tools: [],
                remainingSteps: 3,
              }),
            recordAction: () => Effect.void,
            open: (record) => Effect.sync(() => void opened.push(record)),
          },
          activity: { append: () => Effect.void },
          rows: {
            insertApprovalRow: (row) =>
              Effect.sync(() => {
                mirrored.push(row.origin)
                return 'kept' as const
              }),
          },
        }
      )
    )
    expect(opened.map((record) => record.origin)).toEqual([origin])
    expect(mirrored).toEqual([origin])
  })
})
