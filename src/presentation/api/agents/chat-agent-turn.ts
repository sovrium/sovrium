/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A chat turn on the agent runtime ([internal ref] D2).
 *
 * `/api/ai/chat` and its stream, agent-bound or not, run their turn on
 * `runAgentTurn`. This module builds the turn — the messages, the tools, the
 * model settings, who it runs as — which the turn's program
 * (`application/use-cases/agents/chat-turn/run-chat-turn.ts`) runs, buffered
 * or streamed (`chat-turn-run.ts`).
 *
 * What a chat turn adds to the runtime:
 *
 *  - its own tools — `query_<table>` / `count_<table>` over the tables the
 *    person chatting may read, with or without an agent, and `browser_use` for
 *    an agent granted it — run by {@link runChatTableTool};
 *  - for a declared agent, its actions as tools: the record actions on her
 *    tables and its other declared actions, which the runtime resolves through
 *    the agent's gates like on every other surface;
 *  - the operator-tunable `AI_CHAT_TIMEOUT` deadline and `AI_CHAT_MAX_RETRIES`
 *    retry policy on every model call, and `AI_CHAT_MAX_TOOL_ITERATIONS`
 *    tool rounds.
 */

import { Effect } from 'effect'
import { AiService } from '@/application/ports/services/ai-service'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { dispatchAgentAction } from '@/application/use-cases/agents/agent-action-dispatch'
import { type AgentTurnSpec } from '@/application/use-cases/agents/agent-runtime'
import {
  pinTurnRecordReader,
  type TurnRecordReader,
} from '@/application/use-cases/agents/chat-turn/turn-record-reader'
import { computerReachOf } from '@/application/use-cases/agents/computer-reach'
import {
  agentOfferedUnder,
  type ComputerReach,
} from '@/domain/models/app/agents/computer-agent-service'
import { logError } from '@/infrastructure/logging/logger'
import { agentCallRefusalResponse } from '@/presentation/api/runtime/agent-call-refusal'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import { agentActionToolsFor, agentAttribution, type AgentTurnBinding } from './agent-chat'
import { recordChatActivity } from './chat-activity-log'
import { buildTurnTools } from './chat-browser-tool'
import {
  chatErrorCode,
  chatErrorMessage,
  chatErrorStatus,
  isTransientChatError,
  resolveChatErrorConfig,
  type ChatProviderError,
} from './chat-error-handling'
import { chatTableRoles } from './chat-read-scope'
import {
  resolveMaxToolIterations,
  runChatTableTool,
  toToolCallTables,
  type ChatToolScope,
  type ToolCallTable,
} from './chat-tool-calling'
import { type ChatTurnInput } from './chat-turn-completion'
import { questionContent } from './chat-turn-parts'
import { memberTurnCharge } from './member-allowance-gate'
import type { AgentCaller } from '@/application/ports/services/agent-approval-store'
import type {
  AiError,
  ChatInput,
  ChatMessage,
  ChatReply,
  ChatToolCall,
  ChatToolDefinition,
  MessagePart,
} from '@/application/ports/services/ai-service'
import type { OtherToolResult } from '@/application/use-cases/agents/agent-tool-call'
import type { StepRequirements } from '@/application/use-cases/automations/run/types'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { Context } from 'hono'

/**
 * The tables a turn's tools may reach: the ones the person chatting may read,
 * with or without an agent. An agent's `tools.tables` binds its unattended
 * runs only, so it narrows nothing here.
 */
const resolveTurnToolTables = (input: ChatTurnInput) => toToolCallTables(input.app, input.reader)

/**
 * The per-agent provider overrides an agent-bound turn layers onto every model
 * call — empty for a generic turn.
 */
const agentProviderOverrides = (
  agent: AgentTurnBinding | undefined
): { readonly model?: string; readonly temperature?: number; readonly maxTokens?: number } =>
  agent === undefined
    ? {}
    : {
        temperature: agent.temperature,
        ...(agent.model !== undefined && { model: agent.model }),
        ...(agent.maxTokens !== undefined && { maxTokens: agent.maxTokens }),
      }

/**
 * The declared agent a turn runs as, whose gates its actions pass — none for a
 * generic turn or the built-in System Agent, which takes no actions.
 */
const declaredAgent = (input: ChatTurnInput): Agent | undefined =>
  input.agent === undefined || input.agent.builtIn === true
    ? undefined
    : input.app?.agents?.find((candidate) => candidate.name === input.agent?.name)

/**
 * The person a declared agent answers on this turn: the agent acts as her, so
 * her grants judge each call and its record actions run as her — a visitor
 * signed in to nothing included. None on a turn without a declared agent.
 */
const turnCaller = (input: ChatTurnInput): AgentCaller | undefined => {
  if (declaredAgent(input) === undefined) return undefined
  const person = input.reader
  return {
    userId: person.userId,
    grantOn: (table) => ({
      role: person.role,
      signInMethod: person.signInMethod,
      effectiveRoles:
        table === undefined ? [person.role] : chatTableRoles(input.app, table, person),
      signedOut: person.userId === undefined,
    }),
  }
}

/**
 * One model call under the operator's retry policy: only TRANSIENT failures
 * (503/429) are retried, up to `AI_CHAT_MAX_RETRIES`, each retry one more
 * recorded provider request — so the adapter is told not to retry on its own.
 */
const callWithRetries =
  (maxRetries: number | undefined) =>
  (input: ChatInput): Effect.Effect<ChatReply, AiError, AiService> =>
    maxRetries === undefined
      ? Effect.flatMap(Effect.service(AiService), (ai) => ai.chat(input))
      : Effect.flatMap(Effect.service(AiService), (ai) => ai.chat({ ...input, retry: false })).pipe(
          Effect.retry({ while: isTransientChatError, times: maxRetries })
        )

/**
 * A chat turn's own tools — its table lookups, its browser tool. A lookup
 * answers every refusal and query failure with an error result the model
 * reads; one that throws past that is logged, and handed to the model as a
 * failed lookup rather than ending the turn.
 */
const runTableTool =
  (scope: ChatToolScope, onTurnRecords: TurnRecordReader) =>
  (call: ChatToolCall): Effect.Effect<OtherToolResult, never, StepRequirements> =>
    onTurnRecords(runChatTableTool(call, scope)).pipe(
      // effect-swallow: the model reads the failure as the tool's result and the turn goes on; the defect is logged here.
      Effect.catchDefect((defect) =>
        Effect.sync(() => {
          logError('[ai-chat] a chat tool failed', defect, { tool: call.name })
          return { content: `Error: the "${call.name}" tool failed.`, denied: false }
        })
      )
    )

/** How a chat turn runs: what it replays, and whether it streams. */
interface ChatTurnSpecOptions {
  readonly history: ReadonlyArray<ChatMessage>
  readonly stream: boolean
  /** Files sent earlier in a conversation whose messages are not replayed. */
  readonly carried?: ReadonlyArray<MessagePart>
}

/**
 * The tools a chat turn offers its model: its table lookups and browser tool,
 * then a declared agent's actions, each naming only the tables it reaches, its
 * computer tools only where they can act.
 */
const turnToolDefinitions = (
  input: ChatTurnInput,
  tables: ReadonlyArray<ToolCallTable>,
  agent: Agent | undefined,
  reach: ComputerReach
): ReadonlyArray<ChatToolDefinition> => {
  const toolDefs = tables.map((table) => ({ name: table.name, columns: table.readableColumns }))
  const listed = new Set(tables.map((table) => table.name))
  return [
    ...buildTurnTools(toolDefs, input.app, input.agent),
    ...(agent === undefined
      ? []
      : agentActionToolsFor(agentOfferedUnder(agent, reach), input.app, turnCaller(input), listed)),
  ]
}

/**
 * A turn's tools: a declared agent's actions, through its gates, and the
 * chat's own table lookups and browser, on the services the turn runs on.
 */
const turnTools = (
  input: ChatTurnInput,
  turn: {
    readonly tables: ReadonlyArray<ToolCallTable>
    readonly agent: Agent | undefined
    readonly caller: AgentCaller | undefined
    readonly onTurnRecords: TurnRecordReader
    readonly chargeMember: AgentTurnSpec<StepRequirements>['chargeMember']
  }
): AgentTurnSpec<StepRequirements>['tools'] => {
  const { app } = input
  const { agent, caller } = turn
  const agentName = agentAttribution(input.agent)
  return {
    runAction: (action, props) =>
      app === undefined || agent === undefined
        ? Effect.succeed({ ok: false, error: `the action "${action}" is not available` })
        : dispatchAgentAction({ app, agentName: agent.name, action, props, caller }),
    runOther: runTableTool(
      {
        tables: turn.tables,
        app,
        reader: input.reader,
        ...(agentName !== undefined && { agentName }),
        charged: { agent, chargeMember: turn.chargeMember },
      },
      turn.onTurnRecords
    ),
  }
}

/**
 * The turn a chat request runs, buffered or streamed. Its own tools read on
 * the services the turn runs on, which the agent runtime hands them with.
 */
export const chatTurnSpec = (input: ChatTurnInput, options: ChatTurnSpecOptions) =>
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    const errorConfig = resolveChatErrorConfig(env)
    const tables = yield* resolveTurnToolTables(input)
    // The one service its lookups read that a step's requirements do not hold.
    const onTurnRecords = yield* pinTurnRecordReader()
    const agent = declaredAgent(input)
    const caller = turnCaller(input)
    const { app } = input
    // The member's allowance on the agent, charged by every model call of the turn.
    const requestedById = input.actorName === 'anonymous' ? undefined : input.actorName
    const chargeMember = yield* memberTurnCharge(agent, requestedById)
    const spec: AgentTurnSpec<StepRequirements> = {
      surface: 'chat',
      agent,
      app,
      requestedById,
      chatActor: input.actorName,
      caller,
      setGoingBy: undefined,
      tools: turnTools(input, { tables, agent, caller, onTurnRecords, chargeMember }),
      messages: [
        { role: 'system', content: input.systemPrompt },
        ...options.history,
        {
          role: 'user',
          content: questionContent(input.message, input.parts, options.carried ?? []),
        },
      ],
      toolDefinitions: turnToolDefinitions(input, tables, agent, computerReachOf(env)),
      // `AI_CHAT_MAX_TOOL_ITERATIONS` counts tool ROUNDS; the runtime counts
      // model calls, one more than the rounds they bracket.
      maxSteps: resolveMaxToolIterations(env) + 1,
      model: {
        ...agentProviderOverrides(input.agent),
        ...(errorConfig.timeoutMs !== undefined && { timeoutMs: errorConfig.timeoutMs }),
      },
      stream: options.stream,
      callModel: callWithRetries(errorConfig.maxRetries),
      chargeMember,
    }
    return spec
  })

/**
 * Render a chat-turn provider failure, and record it; a call the agent's
 * day refused is answered as every road answers it. `code` follows the
 * status: 502 is BAD_GATEWAY, 504 GATEWAY_TIMEOUT, and only the 503 keeps
 * SERVICE_UNAVAILABLE.
 *
 * The caller reads only the fixed sentence for the status; the operator's log
 * reads why the model call failed (the provider's status and the start of its
 * answer, as the adapter summarised them), since this is where the failure
 * stops travelling. The raw cause is not logged: it holds the request.
 */
export const chatProviderFailure = (c: Context, failure: ChatProviderError, actorName: string) => {
  if (failure._tag === 'AgentCallRefused') {
    return Effect.succeed(agentCallRefusalResponse(c, failure))
  }
  const status = chatErrorStatus(failure)
  return Effect.sync(() =>
    logError(
      `[ai-chat] the model call failed, answered ${String(status)}`,
      new Error(`${failure._tag}: ${failure.message}`)
    )
  ).pipe(
    Effect.andThen(recordChatActivity({ action: 'ai.chat.error', actorName })),
    Effect.as(
      c.json(errorBody({ error: chatErrorMessage(status), code: chatErrorCode(status) }), status)
    )
  )
}
