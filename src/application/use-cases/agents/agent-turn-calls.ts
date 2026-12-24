/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tool calls of one step of an agent turn, resolved one at a time through
 * the agent's gates (`agent-tool-call.ts`), as the turn's events: each call,
 * then its result, and the calls a pause left unrun.
 */

import { Effect, Ref, Stream } from 'effect'
import { executeAgentToolCall } from './agent-tool-call'
import type { AgentTurnEvent, AgentTurnSpec } from './agent-runtime'
import type { AgentToolRequirements, AgentToolResult } from './agent-tool-call'
import type { ChatMessage, ChatToolCall } from '@/application/ports/services/ai-service'

/** What the model reads for a call its turn did not get to, an earlier one having paused it. */
export const NOT_RUN_CONTENT =
  'Not run: the turn paused, for an approval or a question, before this call.'

/** A call the turn did not get to, because an earlier one paused it. */
const notRun = (call: ChatToolCall): AgentToolResult => ({
  id: call.id,
  name: call.name,
  outcome: 'failed',
  content: NOT_RUN_CONTENT,
})

/**
 * A computer tool the turn did not offer — the family off, or a tool only the
 * desktop app performs on an engine running without it — answers as a tool
 * that does not exist here, before any gate: a call that could never run is
 * never put in front of a person for approval. A model calls tools it was not
 * given; it is told plainly that this one is not there.
 */
const isComputerToolNotOffered = <R>(spec: AgentTurnSpec<R>, call: ChatToolCall): boolean =>
  call.name.startsWith('computer.') &&
  !spec.toolDefinitions.some((tool) => tool.function.name === call.name)

/** The answer to a call naming a tool the turn did not offer. */
const unknownTool = (call: ChatToolCall): AgentToolResult => ({
  id: call.id,
  name: call.name,
  outcome: 'failed',
  content: `Error: unknown tool "${call.name}".`,
})

/**
 * A call that pauses the turn: held for an approval (unless held alone), or
 * asking the person a question.
 */
export const pauses = (result: AgentToolResult): boolean =>
  (result.outcome === 'pending-approval' && result.heldAlone !== true) ||
  result.outcome === 'pending-input'

/** The step a call belongs to: the conversation up to its calls, and the model calls left. */
export interface StepCalls {
  readonly messages: ReadonlyArray<ChatMessage>
  readonly remainingSteps: number
}

/**
 * A step's calls as events, one at a time, in the order the model made them:
 * each `tool_call` streams BEFORE its call runs, so a reader sees it running,
 * then its `tool_result`. Once a call is held for approval, or asks the person
 * a question, the rest of the step does not run, unless the turn holds each
 * call alone (`holdsEachCall`). Each result joins `resolved`.
 */
export const callEvents = <R>(
  spec: AgentTurnSpec<R>,
  calls: ReadonlyArray<ChatToolCall>,
  step: StepCalls,
  resolved: Ref.Ref<ReadonlyArray<AgentToolResult>>
): Stream.Stream<AgentTurnEvent, never, R | AgentToolRequirements> =>
  Stream.fromIterable(calls).pipe(
    Stream.flatMap((call) =>
      Stream.concat(
        Stream.succeed<AgentTurnEvent>({ type: 'tool_call', ...call }),
        Stream.fromEffect(
          Ref.get(resolved).pipe(
            Effect.flatMap((earlier) =>
              spec.holdsEachCall !== true && earlier.some(pauses)
                ? Effect.succeed(notRun(call))
                : isComputerToolNotOffered(spec, call)
                  ? Effect.succeed(unknownTool(call))
                  : // A held call resumes with the conversation plus the step's earlier results;
                    // held alone, its approval runs it and nothing after it.
                    executeAgentToolCall(call, spec, {
                      messages: [...step.messages, ...earlier.map(toolMessage)],
                      tools: spec.toolDefinitions,
                      remainingSteps: spec.holdsEachCall === true ? 0 : step.remainingSteps,
                    })
            ),
            Effect.tap((result) => Ref.update(resolved, (earlier) => [...earlier, result])),
            Effect.map((result): AgentTurnEvent => ({ type: 'tool_result', ...result }))
          )
        )
      )
    )
  )

export const toolMessage = (result: AgentToolResult): ChatMessage => ({
  role: 'tool',
  content: result.content,
  toolCallId: result.id,
})
