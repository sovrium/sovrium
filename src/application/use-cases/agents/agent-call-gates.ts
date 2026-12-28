/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The gates one agent action passes before it runs, whoever wrote the call: the
 * model, or the code the model wrote (`agent-code-run.ts`). {@link judgeAgentCall}
 * is the one place they are asked, in their order; a rule added here holds for
 * both the day it is written.
 */

import { Effect } from 'effect'
import { AgentGuard } from '@/application/ports/services/agent-guard'
import { isAdministratorActRefused } from '@/domain/models/app/agents/administrator-act-validation'
import {
  agentToolRefusal,
  isCallerDeniedAgentAction,
  resolveAgentLimits,
  ungrantedComputerFolder,
  waitsForHuman,
} from '@/domain/models/app/agents/agent-gate-validation'
import { toolCallTable } from '@/domain/models/app/agents/agent-turn-service'
import type { AgentToolContext, AgentToolResult } from './agent-tool-call'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { Agent } from '@/domain/models/app/agents/agent'

/** A call on a table the agent cannot reach. */
const TABLE_NOT_ALLOWED = 'this table is not in the agent’s allowlist'

/**
 * The text a model reads for a refused call. A call the person the agent
 * answers may not make herself reads exactly like a call on a table the agent
 * cannot reach: the text, which the person reads too, never tells her that a
 * table she may not see exists (the records API's 404 rule).
 */
const REFUSAL_TEXT: Readonly<Record<NonNullable<AgentToolResult['refusal']>, string>> = {
  'action-not-allowed': 'this action is not in the agent’s allowlist',
  'table-not-allowed': TABLE_NOT_ALLOWED,
  'role-denied': 'the agent’s role may not do this on this table',
  'caller-denied': TABLE_NOT_ALLOWED,
  'rate-limited': 'the agent has exceeded its action rate limit; try again later',
  queued: 'the agent has used its actions for this minute; try again later',
  'folder-not-granted': 'this folder is not one the agent may reach',
  'asker-gone': 'the account this was asked for no longer exists, so nothing waits for approval',
}

export const refused = (
  call: ChatToolCall,
  refusal: NonNullable<AgentToolResult['refusal']>,
  table: string | undefined
): AgentToolResult => ({
  id: call.id,
  name: call.name,
  outcome: 'denied',
  content: `Error: permission denied — ${REFUSAL_TEXT[refusal]}.`,
  table,
  refusal,
})

/** A call that must wait for a person, whose request could not be saved: nothing waits, nothing ran. */
export const unsaved = (call: ChatToolCall): AgentToolResult => ({
  id: call.id,
  name: call.name,
  outcome: 'failed',
  content: `Error: the request to approve "${call.name}" could not be saved, so it does not wait and it did not run. Try again later.`,
  table: toolCallTable(call.arguments),
})

/** A computer call naming a folder outside the agent's grant: refused unread, naming the folder. */
const folderRefused = (call: ChatToolCall, folder: string): AgentToolResult => ({
  id: call.id,
  name: call.name,
  outcome: 'denied',
  content: `Error: permission denied — the folder "${folder}" is not one this agent may reach.`,
  refusal: 'folder-not-granted',
})

/** Is this an administrator's act the people behind the call may not make here? */
export const isActRefused = (call: ChatToolCall, context: AgentToolContext<unknown>): boolean =>
  isAdministratorActRefused(
    call.name,
    { caller: context.caller?.grantOn(undefined), setGoingBy: context.setGoingBy },
    context.app
  )

/** The gates of steps 1–3: allowlist and role (or her standing in a chat), rate limit, window. */
const gateRefusal = (
  agent: Agent,
  call: ChatToolCall,
  context: AgentToolContext<unknown>
): Effect.Effect<AgentToolResult['refusal'], never, AgentGuard> =>
  Effect.gen(function* () {
    const table = toolCallTable(call.arguments)
    const inChat = context.caller !== undefined
    const refusal = agentToolRefusal(agent, { action: call.name, table }, context.app, inChat)
    if (refusal !== undefined) return refusal
    const caller = context.caller?.grantOn(table)
    const denied =
      caller !== undefined &&
      isCallerDeniedAgentAction({ action: call.name, table, caller }, context.app)
    if (denied || isActRefused(call, context)) return 'caller-denied' as const
    const guard = yield* AgentGuard
    return yield* guard.admitAction({
      name: agent.name,
      role: agent.role,
      maxActionsPerMinute: resolveAgentLimits(agent.limits).maxActionsPerMinute,
    })
  })

/** What the gates answer of one call: it is refused, it waits for a human, or it may run. */
export type AgentCallVerdict =
  | { readonly kind: 'refused'; readonly result: AgentToolResult }
  | { readonly kind: 'waits' }
  | { readonly kind: 'runs' }

/** Judge one agent action: allowlist and role, limits, granted folder, then whether it waits. */
export const judgeAgentCall = (
  agent: Agent,
  call: ChatToolCall,
  context: AgentToolContext<unknown>
): Effect.Effect<AgentCallVerdict, never, AgentGuard> =>
  Effect.gen(function* () {
    const refusal = yield* gateRefusal(agent, call, context)
    if (refusal !== undefined) {
      const result = refused(call, refusal, toolCallTable(call.arguments))
      return { kind: 'refused', result } as const
    }
    const ungranted = ungrantedComputerFolder(agent, call.name, call.arguments)
    if (ungranted !== undefined) {
      return { kind: 'refused', result: folderRefused(call, ungranted) } as const
    }
    const waits = waitsForHuman(agent, call.name, context.caller !== undefined)
    return { kind: waits ? ('waits' as const) : ('runs' as const) }
  }).pipe(Effect.withSpan('agents.judge-call', { attributes: { 'agent.tool': call.name } }))
