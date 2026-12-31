/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What each model call of an agent turn costs, and who it is charged to: the
 * agent's daily budget (`maxTokensPerDay`) and, on a turn a member started
 * with an agent that counts her tokens, her allowance (`limits.perMember`).
 *
 * The one gate every model call of a declared agent passes, on every road: a
 * disabled agent is refused, then, before the call starts, its estimate is
 * reserved of the day
 * (`AgentGuard.reserveTokens`), and a day that cannot hold it, or cannot be
 * read, refuses the call before the model is asked. Once the call ended, its
 * cost replaces the estimate, once, on whichever path ended it.
 */

import { Cause, Effect, Exit, Option, Ref, Stream, type Scope } from 'effect'
import { AgentGuard, type TokenReservation } from '@/application/ports/services/agent-guard'
import { AgentCallRefused, AiService, messageText } from '@/application/ports/services/ai-service'
import {
  agentCallRefusalSentence,
  callEstimate,
  DEFAULT_QUOTABLE_FILE_CHARACTERS,
  type CallSent,
} from '@/domain/models/app/agents/agent-daily-budget-service'
import { resolveAgentLimits } from '@/domain/models/app/agents/agent-gate-validation'
import { resolveAnswerCap } from '@/domain/models/app/agents/answer-cap-service'
import { estimatedTurnTokens } from '@/domain/models/app/agents/member-allowance-service'
import type { StepItem } from './agent-model-step'
import type {
  AiCallBounds,
  ChatMessage,
  ChatReply,
  ChatToolDefinition,
} from '@/application/ports/services/ai-service'
import type { Agent } from '@/domain/models/app/agents/agent'

/** The declared agent a call runs as: what its day is checked and charged by. */
export type BudgetedAgent = Pick<Agent, 'name' | 'enabled' | 'limits' | 'maxTokens'>

/** What a turn says about who its calls are charged to. */
export interface ChargedTurn {
  /** The declared agent the turn runs as, whose daily budget counts every call. */
  readonly agent?: BudgetedAgent | undefined
  /** The member's allowance, when a member started the turn with an agent that counts it. */
  readonly chargeMember?: ((tokens: number) => Effect.Effect<void>) | undefined
}

/** Characters of everything a call sends: the prompt, the conversation, the tool results. */
const sentCharacters = (sent: ReadonlyArray<ChatMessage>): number =>
  sent.reduce((total, message) => total + messageText(message.content).length, 0)

/** The parts of a call's messages of one kind: its attached images, or its files. */
const partsOf = (sent: ReadonlyArray<ChatMessage>, type: 'image' | 'file'): number =>
  sent.reduce(
    (total, message) =>
      typeof message.content === 'string'
        ? total
        : total + message.content.filter((part) => part.type === type).length,
    0
  )

/** A tool definition as the adapter sends it: its name, description and parameters. */
const toolCharacters = (tools: ReadonlyArray<ChatToolDefinition>): number =>
  tools.reduce(
    (total, tool) =>
      total +
      JSON.stringify({
        name: tool.function.name,
        description: tool.function.description,
        parameters: tool.function.parameters,
      }).length,
    0
  )

/** What a call sends, as its estimate counts it: text, tool definitions, files and images. */
const callSent = (
  sent: ReadonlyArray<ChatMessage>,
  tools: ReadonlyArray<ChatToolDefinition>
): CallSent => ({
  characters: sentCharacters(sent) + toolCharacters(tools),
  files: partsOf(sent, 'file'),
  images: partsOf(sent, 'image'),
})

/** The figures the AI adapter applies to a call; the defaults when it reports none. */
const adapterBounds: Effect.Effect<AiCallBounds> = Effect.map(
  Effect.serviceOption(AiService),
  (service) =>
    Option.getOrUndefined(Option.map(service, (ai) => ai.callBounds?.())) ?? {
      maxTokens: undefined,
      files: DEFAULT_QUOTABLE_FILE_CHARACTERS,
    }
)

/**
 * The gate before a model call: a disabled agent is refused, then the call's
 * estimate is reserved of the agent's day, or the call refused. A turn with
 * no declared agent reserves nothing.
 */
const admitCall = (
  spec: ChargedTurn,
  sent: ReadonlyArray<ChatMessage>,
  tools: ReadonlyArray<ChatToolDefinition>
): Effect.Effect<TokenReservation | undefined, AgentCallRefused, AgentGuard> => {
  const { agent } = spec
  if (agent === undefined) return Effect.undefined
  if (agent.enabled === false) {
    return Effect.fail(
      new AgentCallRefused({
        agent: agent.name,
        reason: 'disabled',
        message: agentCallRefusalSentence(agent.name, 'disabled'),
      })
    )
  }
  return Effect.flatMap(
    Effect.all([Effect.service(AgentGuard), adapterBounds]),
    ([guard, bounds]) =>
      guard.reserveTokens({
        agent: agent.name,
        maxTokensPerDay: resolveAgentLimits(agent.limits).maxTokensPerDay,
        tokens: callEstimate(callSent(sent, tools), {
          files: bounds.files,
          answerCap: resolveAnswerCap(agent.maxTokens, bounds.maxTokens),
        }),
      })
  )
}

/** Settle a reserved call: its cost replaces its estimate of the agent's day. */
const settleAgent = (
  reservation: TokenReservation | undefined,
  cost: number
): Effect.Effect<void, never, AgentGuard> =>
  reservation === undefined
    ? Effect.void
    : Effect.flatMap(Effect.service(AgentGuard), (guard) => guard.settleTokens(reservation, cost))

/**
 * What a model call cost: the tokens its provider reported, or, when it
 * reported none, one per four characters of the text sent and received.
 */
export const replyTokens = (sent: ReadonlyArray<ChatMessage>, reply: ChatReply): number =>
  reply.usage !== undefined && reply.usage.totalTokens > 0
    ? reply.usage.totalTokens
    : estimatedTurnTokens(
        sentCharacters(sent),
        reply.content.length + (reply.reasoning?.length ?? 0)
      )

/** Charge a reply's tokens to the agent's daily budget, and to the member's allowance. */
const chargeReply = (
  spec: ChargedTurn,
  reservation: TokenReservation | undefined,
  sent: ReadonlyArray<ChatMessage>,
  reply: ChatReply
): Effect.Effect<void, never, AgentGuard> =>
  Effect.andThen(
    settleAgent(reservation, replyTokens(sent, reply)),
    spec.chargeMember === undefined ? Effect.void : spec.chargeMember(replyTokens(sent, reply))
  ).pipe(Effect.withSpan('agents.charge-reply-tokens'))

/** What one model call has streamed so far, and whether its cost was charged. */
interface StepMeter {
  readonly settled: boolean
  /** Characters of content and reasoning the call streamed. */
  readonly streamed: number
  /** The reply the call assembled, once it arrived. */
  readonly reply?: ChatReply | undefined
}

/** One model call's meter: what it streamed is noted, and its cost is charged exactly once. */
export interface MeteredStep {
  /** The call's stream, noting each delta and its reply as they pass. */
  readonly track: <E, R>(
    items: Stream.Stream<StepItem, E, R>
  ) => Stream.Stream<StepItem, E, R | AgentGuard>
  /** Charge the reply the call assembled, unless an interruption already charged the call. */
  readonly settle: (reply: ChatReply) => Effect.Effect<void, never, AgentGuard>
}

/** Her message: the text of the last message the member sent in the conversation. */
const herMessageLength = (sent: ReadonlyArray<ChatMessage>): number =>
  messageText(sent.findLast((message) => message.role === 'user')?.content ?? '').length

/**
 * What a call that never reached its charge costs, once it ended, to the
 * agent's daily budget and to the member's allowance alike:
 *  - its reply had arrived with the provider's usage: that usage;
 *  - stopped, cut off or ended without a reply (or with one reporting no usage):
 *    the question and what streamed, one token per four characters, rounded up,
 *    never nothing;
 *  - the provider failed before streaming anything: nothing, no answer having
 *    come, so the reservation is given back in full.
 */
const chargeUnsettled = (
  spec: ChargedTurn,
  reservation: TokenReservation | undefined,
  sent: ReadonlyArray<ChatMessage>,
  ended: { readonly meter: StepMeter; readonly providerFailed: boolean }
): Effect.Effect<void, never, AgentGuard> => {
  const { meter, providerFailed } = ended
  if (meter.reply?.usage !== undefined) return chargeReply(spec, reservation, sent, meter.reply)
  if (meter.reply === undefined && providerFailed && meter.streamed === 0) {
    return settleAgent(reservation, 0)
  }
  const estimate = estimatedTurnTokens(herMessageLength(sent), meter.streamed)
  const member = meter.reply === undefined ? estimate : replyTokens(sent, meter.reply)
  return Effect.andThen(
    settleAgent(reservation, estimate),
    spec.chargeMember === undefined ? Effect.void : spec.chargeMember(member)
  )
}

/**
 * Admit and meter one model call of a turn.
 *
 * The call's estimate (what it sends, `tools` the definitions it offers, and
 * the answer it allows) is reserved of the agent's day first; a day that cannot
 * hold it fails with `AgentCallRefused`, and the model is not asked. The
 * call's cost is then charged once: by `settle` when its reply is handled, or,
 * when the call ends before that (stopped, the connection dropped, the
 * provider cut the stream short), by the stream's own finalizer, which runs
 * uninterruptibly on that very path. Marking the call charged and charging it
 * are one uninterruptible step, so neither path can skip the charge or repeat
 * it. A call cut off by a crash stays counted at its estimate.
 *
 * The reservation and its settlement are acquired as one (`acquireRelease`,
 * in the caller's scope): a call whose scope closes before it was ever run,
 * an interruption between the reservation and the call included, gives its
 * estimate back in full, the model never having been asked.
 */
export const meterModelStep = (
  spec: ChargedTurn,
  sent: ReadonlyArray<ChatMessage>,
  tools: ReadonlyArray<ChatToolDefinition> = []
): Effect.Effect<MeteredStep, AgentCallRefused, AgentGuard | Scope.Scope> =>
  Effect.gen(function* () {
    const meter = yield* Ref.make<StepMeter>({ settled: false, streamed: 0 })
    const claim = Ref.getAndUpdate(meter, (state) => ({ ...state, settled: true }))
    const reservation = yield* Effect.acquireRelease(admitCall(spec, sent, tools), (reserved) =>
      Effect.flatMap(claim, (state) => (state.settled ? Effect.void : settleAgent(reserved, 0)))
    )
    const metered: MeteredStep = {
      track: (items) =>
        items.pipe(
          Stream.tap((item) =>
            Ref.update(meter, (state) =>
              item.kind === 'event'
                ? { ...state, streamed: state.streamed + item.event.delta.length }
                : { ...state, reply: item.reply }
            )
          ),
          Stream.onExit((exit) =>
            Effect.uninterruptible(
              Effect.flatMap(claim, (state) =>
                state.settled
                  ? Effect.void
                  : chargeUnsettled(spec, reservation, sent, {
                      meter: state,
                      providerFailed: Exit.isFailure(exit) && Cause.hasFails(exit.cause),
                    })
              )
            )
          )
        ),
      settle: (reply) =>
        Effect.uninterruptible(
          Effect.flatMap(claim, (state) =>
            state.settled ? Effect.void : chargeReply(spec, reservation, sent, reply)
          )
        ),
    }
    return metered
  }).pipe(Effect.withSpan('agents.meter-model-step'))
