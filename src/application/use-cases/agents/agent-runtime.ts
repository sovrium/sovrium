/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one agent runtime ([internal ref] D2).
 *
 * Every agent turn runs here — a chat turn and its stream, an automation's
 * `ai:agent` step, a scheduled run, an approved action resumed. The runtime
 * asks the model, resolves each tool call through the agent's gates
 * (`agent-tool-call.ts`), one at a time, hands every result back, and stops on
 * a final answer, on its step cap, or on a pause. The loop is Sovrium's: each
 * step is one `AiService` call, admitted by the agent's daily budget first
 * (`meterModelStep`). A surface only decides how the turn is delivered.
 *
 * Events, in order: the model's `content` / `reasoning` deltas, then for each
 * call it made a `tool_call` and its `tool_result`, then the next step's, and
 * a last `done`. A turn the provider cut short mid-stream ends WITHOUT `done`.
 *
 * Failures: a failure on the FIRST step — the provider's, or the call refused
 * by the agent's day — fails the stream, nothing having happened yet. On a
 * later step it ends the turn with `done { finishReason: 'error' }`, carrying
 * the refusal when the agent's day refused it: work already done stands.
 *
 * Cancellation is interruption. A tool call is uninterruptible once started,
 * so interrupting the consumer stops the turn at the next step boundary and
 * never leaves half a write; the caller that interrupted ends its own stream.
 */

import { Effect, Ref, Stream } from 'effect'
import { logError } from '@/infrastructure/logging/logger'
import { bufferedStep, streamedStep, type StepItem } from './agent-model-step'
import { withAgentSkills } from './agent-skill-tools'
import { callEvents, pauses, toolMessage, type StepCalls } from './agent-turn-calls'
import { meterModelStep, type MeteredStep } from './agent-turn-charges'
import { canShowAForm, withAskUser } from './ask-user-tool'
import { withAgentMcpTools } from './mcp-agent-tools'
import type { AgentToolContext, AgentToolRequirements, AgentToolResult } from './agent-tool-call'
import type {
  AgentCallRefused,
  AiService,
  AiError,
  ChatFinishReason,
  ChatInput,
  ChatMessage,
  ChatReply,
  ChatToolDefinition,
  ChatUsage,
} from '@/application/ports/services/ai-service'
import type { McpClient } from '@/application/ports/services/mcp-client'

/** One event of an agent turn. */
export type AgentTurnEvent =
  | { readonly type: 'content'; readonly delta: string }
  | { readonly type: 'reasoning'; readonly delta: string }
  | {
      readonly type: 'tool_call'
      readonly id: string
      readonly name: string
      readonly arguments: Record<string, unknown>
    }
  | ({ readonly type: 'tool_result' } & AgentToolResult)
  | {
      readonly type: 'done'
      readonly model: string
      readonly finishReason: ChatFinishReason
      readonly usage?: ChatUsage | undefined
      /** The text of the turn's last model reply — what a buffered surface returns. */
      readonly reply: string
      /** Model calls the turn made. */
      readonly steps: number
      /** The later call the agent's daily budget refused, ending the turn. */
      readonly refused?: AgentCallRefused | undefined
    }

/** The model settings a turn calls with. */
export interface AgentTurnModel {
  readonly model?: string | undefined
  readonly temperature?: number | undefined
  readonly maxTokens?: number | undefined
  readonly timeoutMs?: number | undefined
}

/** One agent turn. */
export interface AgentTurnSpec<R> extends AgentToolContext<R> {
  /** The conversation so far: system prompt, history, the new user message. */
  readonly messages: ReadonlyArray<ChatMessage>
  /** The tools advertised to the model. */
  readonly toolDefinitions: ReadonlyArray<ChatToolDefinition>
  /** Model calls the turn may make; with tools still asked for at the last, it ends `tool-limit`. */
  readonly maxSteps: number
  readonly model?: AgentTurnModel | undefined
  /** Stream each model call (a forwarding surface) rather than buffer it. */
  readonly stream?: boolean | undefined
  /**
   * How a buffered step calls the model — a surface's retry policy wraps the
   * port here. Defaults to `AiService.chat`.
   */
  readonly callModel?:
    ((input: ChatInput) => Effect.Effect<ChatReply, AiError, AiService>) | undefined
  /**
   * Charge each model call's tokens to the member who started the turn, when
   * the agent counts them (`limits.perMember`). Set by the chat surfaces only:
   * a turn no member started counts toward no member.
   */
  readonly chargeMember?: ((tokens: number) => Effect.Effect<void>) | undefined
  /**
   * Each held call is held alone: the step's other calls are still judged and
   * run, and an approved call runs only itself, never the rest of the turn.
   * Set for an agent acting on received email (`ai-agent.ts`), whose every
   * write and outbound call waits for a person.
   */
  readonly holdsEachCall?: true | undefined
}

/** The requirements of a whole turn. */
export type AgentTurnRequirements = AiService | AgentToolRequirements | McpClient

interface TurnState {
  readonly messages: ReadonlyArray<ChatMessage>
  /** Model calls made so far. */
  readonly step: number
  readonly usage: ChatUsage | undefined
}

const addUsage = (
  total: ChatUsage | undefined,
  next: ChatUsage | undefined
): ChatUsage | undefined =>
  next === undefined
    ? total
    : total === undefined
      ? next
      : {
          inputTokens: total.inputTokens + next.inputTokens,
          outputTokens: total.outputTokens + next.outputTokens,
          totalTokens: total.totalTokens + next.totalTokens,
        }

const chatInput = <R>(spec: AgentTurnSpec<R>, messages: ReadonlyArray<ChatMessage>): ChatInput => ({
  messages,
  ...(spec.toolDefinitions.length > 0 && { tools: spec.toolDefinitions }),
  ...(spec.model?.model !== undefined && { model: spec.model.model }),
  ...(spec.model?.temperature !== undefined && { temperature: spec.model.temperature }),
  ...(spec.model?.maxTokens !== undefined && { maxTokens: spec.model.maxTokens }),
  ...(spec.model?.timeoutMs !== undefined && { timeoutMs: spec.model.timeoutMs }),
})

const done = (
  reply: ChatReply,
  finishReason: ChatFinishReason,
  state: Pick<TurnState, 'usage' | 'step'>
): AgentTurnEvent => ({
  type: 'done',
  model: reply.model,
  finishReason,
  usage: state.usage,
  reply: reply.content,
  steps: state.step,
})

/** The end of a turn whose later call the agent's day refused. */
const refusedDone = (refused: Readonly<AgentCallRefused>, state: TurnState): DoneEvent => ({
  type: 'done',
  model: '',
  finishReason: 'error',
  usage: state.usage,
  reply: '',
  steps: state.step,
  refused,
})

/** A reply's own finish, as a turn's: a turn never ends on `tool-calls`. */
const turnFinish = (reply: ChatReply): ChatFinishReason =>
  reply.finishReason === undefined || reply.finishReason === 'tool-calls'
    ? 'stop'
    : reply.finishReason

/** After a reply: finish, or resolve its calls and go on. */
const afterReply = <R>(
  spec: AgentTurnSpec<R>,
  state: TurnState,
  reply: ChatReply,
  meter: MeteredStep
): Stream.Stream<AgentTurnEvent, AiError, R | AgentTurnRequirements> =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* meter.settle(reply)
      const usage = addUsage(state.usage, reply.usage)
      const calls = reply.toolCalls ?? []
      if (calls.length === 0)
        return Stream.succeed(done(reply, turnFinish(reply), { usage, step: state.step }))
      if (state.step >= spec.maxSteps)
        return Stream.succeed(done(reply, 'tool-limit', { usage, step: state.step }))
      const messages: ReadonlyArray<ChatMessage> = [
        ...state.messages,
        { role: 'assistant', content: reply.content, toolCalls: calls },
      ]
      const resolved = yield* Ref.make<ReadonlyArray<AgentToolResult>>([])
      const step: StepCalls = { messages, remainingSteps: spec.maxSteps - state.step }
      const rest = Stream.unwrap(
        Effect.map(
          Ref.get(resolved),
          (results): Stream.Stream<AgentTurnEvent, AiError, R | AgentTurnRequirements> =>
            results.some(pauses) || results.every((result) => result.outcome === 'denied')
              ? Stream.succeed(done(reply, 'stop', { usage, step: state.step }))
              : runStep(spec, {
                  messages: [...messages, ...results.map(toolMessage)],
                  step: state.step,
                  usage,
                })
        )
      )
      return Stream.concat(callEvents(spec, calls, step, resolved), rest)
    })
  )

/** One model call, admitted by the agent's day, then whatever its reply calls for. */
const runStep = <R>(
  spec: AgentTurnSpec<R>,
  state: TurnState
): Stream.Stream<AgentTurnEvent, AiError, R | AgentTurnRequirements> =>
  Stream.unwrap(
    meterModelStep(spec, state.messages, spec.toolDefinitions).pipe(
      Effect.map((meter) => meteredStep(spec, state, meter)),
      Effect.catchTag('AgentCallRefused', (refused) =>
        state.step === 0
          ? Effect.fail(refused)
          : Effect.succeed(Stream.succeed<AgentTurnEvent>(refusedDone(refused, state)))
      )
    )
  )

/** One model call, metered: a call stopped or cut off before its reply is still charged once. */
const meteredStep = <R>(
  spec: AgentTurnSpec<R>,
  state: TurnState,
  meter: MeteredStep
): Stream.Stream<AgentTurnEvent, AiError, R | AgentTurnRequirements> => {
  const next: TurnState = { ...state, step: state.step + 1 }
  const input = chatInput(spec, state.messages)
  const model = spec.stream === true ? streamedStep(input) : bufferedStep(spec.callModel, input)
  const call = meter.track(model)
  const items =
    state.step === 0
      ? call
      : call.pipe(
          Stream.tapError((error) =>
            Effect.sync(() => {
              logError('[agent-runtime] a later model call failed; the turn ends on error', error, {
                surface: spec.surface,
              })
            })
          ),
          // effect-swallow: the work earlier steps did stands; the turn ends with `done { finishReason: 'error' }` and the failure is logged above.
          Stream.catch(() => Stream.succeed(failedStep(state)))
        )
  return items.pipe(
    Stream.flatMap((item) =>
      item.kind === 'event'
        ? Stream.succeed(item.event)
        : item.reply.finishReason === 'error' && item.reply.model === ''
          ? Stream.succeed(done(item.reply, 'error', state))
          : afterReply(spec, next, item.reply, meter)
    )
  )
}

/** A later step's provider failure, as the reply that ends the turn on `error`. */
const failedStep = (state: TurnState): StepItem => ({
  kind: 'reply',
  reply: {
    content: '',
    model: '',
    finishReason: 'error',
    ...(state.usage !== undefined && { usage: state.usage }),
  },
})

/**
 * Run one agent turn, as a stream of its events.
 *
 * Whatever the surface, the agent's external MCP tools — of the servers its
 * `mcp.servers` names, and only those — join the tools the surface brings, and
 * an agent with skills carries their index and the `load_skill` tool. On a
 * streamed chat with a signed-in person, the agent can also ask her a question
 * (`ask_user`), which pauses the turn until she answers — and so can an
 * external MCP server the agent calls, whose question is relayed to her.
 */
export const runAgentTurn = <R>(
  spec: AgentTurnSpec<R>
): Stream.Stream<AgentTurnEvent, AiError, R | AgentTurnRequirements> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const skilled = yield* withAgentSkills(spec.agent, spec)
      const asking = yield* withAskUser(spec, skilled.tools)
      const advertised = [
        ...spec.toolDefinitions,
        ...skilled.toolDefinitions,
        ...asking.toolDefinitions,
      ]
      const external = yield* withAgentMcpTools(
        spec.agent,
        asking.tools,
        advertised,
        canShowAForm(spec)
      )
      return runStep(
        {
          ...spec,
          tools: external.tools,
          toolDefinitions: [...advertised, ...external.toolDefinitions],
        },
        { messages: skilled.messages, step: 0, usage: undefined }
      )
    })
  )

/** What a whole turn did. */
export interface AgentTurnResult {
  readonly events: ReadonlyArray<AgentTurnEvent>
  /** The text of the last model reply. */
  readonly reply: string
  readonly model: string
  /** `undefined` when the provider cut the turn short. */
  readonly finishReason: ChatFinishReason | undefined
  readonly usage: ChatUsage | undefined
  /** Model calls the turn made. */
  readonly steps: number
  /** Every resolved tool call, in order. */
  readonly toolResults: ReadonlyArray<AgentToolResult>
  /** The later call the agent's daily budget refused, ending the turn. */
  readonly refused?: AgentCallRefused | undefined
}

type DoneEvent = Extract<AgentTurnEvent, { readonly type: 'done' }>

/** A turn's events, summarised; a turn cut short has no `done` to read. */
const summarise = (events: ReadonlyArray<AgentTurnEvent>): AgentTurnResult => {
  const last = events.findLast((event): event is DoneEvent => event.type === 'done')
  return {
    events,
    reply: last?.reply ?? '',
    model: last?.model ?? '',
    finishReason: last?.finishReason,
    usage: last?.usage,
    steps: last?.steps ?? 0,
    toolResults: events.flatMap((event) => (event.type === 'tool_result' ? [event] : [])),
    refused: last?.refused,
  }
}

/** Run one agent turn to its end, for a surface that returns it whole. */
export const runAgentTurnToEnd = <R>(
  spec: AgentTurnSpec<R>
): Effect.Effect<AgentTurnResult, AiError, R | AgentTurnRequirements> =>
  Stream.runCollect(runAgentTurn(spec)).pipe(
    Effect.map((collected) => summarise([...collected])),
    Effect.withSpan('agents.run-agent-turn', { attributes: { 'agent.surface': spec.surface } })
  )
