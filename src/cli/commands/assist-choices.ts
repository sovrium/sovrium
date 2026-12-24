/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The guided mode of the builder, and its own sentence when nothing changed.
 *
 * An operation that answers with `choices` pauses the request on the window's
 * question, its answers being the choices' labels. The person's tap comes back
 * as a message answering that question: when its text is exactly one label,
 * the builder makes that choice's call itself, through the same tools as a
 * model's call. Any other words go to the model. The engine never reads the
 * person's sentence: a tap is told only by exact equality with a label of the
 * open question.
 */

import { Effect } from 'effect'
import {
  emitFor,
  placeOfRun,
  type AssistChoice,
  type Core,
  type RequestState,
} from './assist-session-core'
import type { BuilderLocale } from './assist-provider'
import type { ChatMessage, ChatToolCall } from '@/application/ports/services/ai-service'
import type { AssistTools } from '@/application/use-cases/ai/assist-turn-types'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'

/** The builder's question over an operation's choices, in the window's language. */
export const CHOICE_QUESTION_WORDS: Readonly<Record<BuilderLocale, string>> = {
  en: 'Which one do you mean?',
  fr: 'Lequel veux-tu dire ?',
}

/**
 * The builder's own sentence after a request that changed nothing once an
 * operation refused, in the window's language: read from its record of
 * changes, never from the model's words.
 */
export const NOTHING_CHANGED_WORDS: Readonly<Record<BuilderLocale, string>> = {
  en: 'Nothing was changed in your app.',
  fr: 'Rien n’a été modifié dans ton app.',
}

/** Ask the person which of the operation's choices they mean, on the window's question. */
export const askChoices = async (
  core: Core,
  state: RequestState,
  choices: ReadonlyArray<AssistChoice>
): Promise<void> => {
  const text = CHOICE_QUESTION_WORDS[core.locale]
  const questionId = crypto.randomUUID()
  state.said = text
  state.question = { id: questionId, choices }
  const labels = choices.map((choice) => choice.label)
  core.context.send({ type: 'question', turnId: state.turnId, questionId, text, choices: labels })
  await core.context.transcript.append({
    type: 'question',
    turnId: state.turnId,
    text,
    place: placeOfRun(core, state.turnId),
  })
}

/** The served tool an operation's call is made through, in this window's tools. */
const servedName = (core: Core, operation: string): string | undefined =>
  core.context.tools.definitions
    .map((definition) => definition.function.name)
    .find((name) => name === operation || name.endsWith(`_${operation}`))

/**
 * The choice a message taps: it answers the open question, and its text is
 * exactly one of its labels; with the call it stands for. `undefined` for
 * anything else, which the model reads as the person's words.
 */
export const tappedChoice = (
  core: Core,
  state: RequestState,
  frame: Extract<BuilderInboundFrame, { type: 'message' }>
): { readonly label: string; readonly call: ChatToolCall } | undefined => {
  const { question } = state
  if (question === undefined || frame.inReplyTo !== question.id) return undefined
  const choice = question.choices.find((each) => each.label === frame.text)
  const name = choice === undefined ? undefined : servedName(core, choice.call.name)
  if (choice === undefined || name === undefined) return undefined
  return {
    label: choice.label,
    call: { id: `choice-${crypto.randomUUID()}`, name, arguments: choice.call.args },
  }
}

/** The conversation a tapped choice goes on from: the held call answered with the pick, then its call. */
export const choiceMessages = (
  messages: ReadonlyArray<ChatMessage>,
  held: ChatToolCall,
  label: string,
  chosen: ChatToolCall
): ReadonlyArray<ChatMessage> => [
  ...messages,
  {
    role: 'tool',
    content: `Not made. The person chose: ${JSON.stringify(label)}`,
    toolCallId: held.id,
  },
  { role: 'assistant', content: '', toolCalls: [chosen] },
]

/** The window's tools, each refusal an operation answers noted on the request. */
const toolsNotingRefusals = (core: Core, state: RequestState): AssistTools => ({
  ...core.context.tools,
  run: (name, args, consent) =>
    Effect.tap(core.context.tools.run(name, args, consent), (result) =>
      Effect.sync(() => {
        if (result.status === 'refused') state.refused = true
      })
    ),
})

/** Whether the request has changed nothing yet. */
const nothingChangedYet = (state: RequestState): boolean =>
  state.changes.length === 0 && state.cards.length === 0

/**
 * The request's own emit, holding the model's words once an operation refused
 * while nothing has changed yet: they are said at the end of the request,
 * after the builder's own sentence when nothing changed, or as soon as a
 * change is made, before it. Their content is never read.
 */
export const emitHoldingAfterRefusal =
  (core: Core, state: RequestState) =>
  (event: Parameters<ReturnType<typeof emitFor>>[0]): Effect.Effect<void> => {
    const emit = emitFor(core, state.turnId)
    if (event.type === 'content' && state.refused && nothingChangedYet(state))
      return Effect.sync(() => {
        state.heldWords = [...state.heldWords, event.text]
      })
    if (event.type !== 'change') return emit(event)
    return Effect.andThen(heldWordsSaid(core, state), emit(event))
  }

/** The model's words held after a refusal, said in the order the model said them. */
const heldWordsSaid = (core: Core, state: RequestState): Effect.Effect<void> =>
  Effect.suspend(() => {
    const held = state.heldWords
    state.heldWords = []
    const emit = emitFor(core, state.turnId)
    return Effect.forEach(held, (text) => emit({ type: 'content', text }), { discard: true })
  })

/** The model's words held after a refusal, said now. */
export const sayHeldWords = (core: Core, state: RequestState): Promise<void> =>
  Effect.runPromise(heldWordsSaid(core, state))

/**
 * At the end of a request: when it changed nothing once an operation refused,
 * the builder says so itself, first, then the model's held words; otherwise
 * the held words alone.
 */
export const sayNothingChanged = async (core: Core, state: RequestState): Promise<void> => {
  if (state.changes.length === 0 && state.refused) {
    const text = NOTHING_CHANGED_WORDS[core.locale]
    await Effect.runPromise(emitFor(core, state.turnId)({ type: 'content', text }))
  }
  await sayHeldWords(core, state)
}

/**
 * What a run of the request reads from the request itself, so it lasts across
 * its pauses: the tools noting refusals, the emit holding words after one, and
 * whether an answer said something is out of reach.
 */
export const requestTurnParts = (core: Core, state: RequestState) => ({
  tools: toolsNotingRefusals(core, state),
  emit: emitHoldingAfterRefusal(core, state),
  outOfReach: {
    said: Effect.sync(() => state.outOfReach),
    note: Effect.sync(() => {
      state.outOfReach = true
    }),
  },
})
