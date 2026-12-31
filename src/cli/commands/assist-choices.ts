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
 * model's call, and tells the model so in the answer to the call the model did
 * make: no call the model did not make is ever put in its conversation. Any other words go to the model. The engine never reads the
 * person's sentence: a tap is told only by exact equality with a label of the
 * open question.
 */

import { Effect } from 'effect'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  emitFor,
  placeOfRun,
  type AssistChoice,
  type Core,
  type RequestState,
} from './assist-session-core'
import type { BuilderLocale } from './assist-provider'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type { AssistTools } from '@/application/use-cases/ai/assist-turn-types'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'
import type { EditOperationResult } from '@/domain/models/api/config/edit-operation-result'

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

/** A tapped choice: its label, and the call the builder makes for it. */
export type Tap = RequestState['taps'][number]

/**
 * The choice a message taps: it answers the open question, and its text is
 * exactly one of its labels; with the call it stands for, which answers the
 * model's `held` one and so takes its id. `undefined` for anything else, which
 * the model reads as the person's words.
 */
export const tappedChoice = (
  core: Core,
  state: RequestState,
  held: ChatToolCall,
  frame: Extract<BuilderInboundFrame, { type: 'message' }>
): Tap | undefined => {
  const { question } = state
  if (question === undefined || frame.inReplyTo !== question.id) return undefined
  const choice = question.choices.find((each) => each.label === frame.text)
  const name = choice === undefined ? undefined : servedName(core, choice.call.name)
  if (choice === undefined || name === undefined) return undefined
  return {
    label: choice.label,
    call: { id: held.id, name, arguments: choice.call.args },
  }
}

/** Note a tap on the request: added to the earlier ones when it answers the same call of the model. */
export const noteTap = (state: RequestState, tap: Tap): void => {
  const same = state.taps.at(-1)?.call.id === tap.call.id
  state.taps = same ? [...state.taps, tap] : [tap]
}

/**
 * The answer the model reads to its call `callId`: when the person tapped a
 * choice for it, what they chose and the call the builder made come first, as
 * a field of the operation's answer so that answer still reads as one.
 */
export const answerAfterTaps = (
  taps: ReadonlyArray<Tap>,
  callId: string,
  content: string
): string => {
  const own = taps.filter((tap) => tap.call.id === callId)
  if (own.length === 0) return content
  const chosen = own
    .map(
      ({ label, call }) =>
        `Your own call was not made. The person chose ${JSON.stringify(label)}, so the builder called ${call.name} ${JSON.stringify(call.arguments)}.`
    )
    .join(' ')
  const answer = parseJsonText(content)
  return typeof answer === 'object' && answer !== null && !Array.isArray(answer)
    ? JSON.stringify({ chosen, ...answer })
    : `${chosen} ${content}`
}

/**
 * The window's tools, each call that changed nothing noted on the request: one
 * refused, or a change the app already had. Reading is not a change.
 */
const toolsNotingRefusals = (core: Core, state: RequestState): AssistTools => ({
  ...core.context.tools,
  run: (name, args, consent) =>
    Effect.tap(core.context.tools.run(name, args, consent), (result) =>
      Effect.sync(() => {
        if (madeNoChange(result, core.context.tools.readOnly(name))) state.refused = true
      })
    ),
})

/** Whether an operation's answer is that of a change not made, or already so. */
const madeNoChange = (result: EditOperationResult, readOnly: boolean): boolean =>
  result.status === 'refused' ||
  (!readOnly && result.status === 'done' && result.changed.length === 0)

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
 * its pauses: the tools noting refusals, the emit holding words after one,
 * whether an answer said something is out of reach, and what the person tapped.
 */
export const requestTurnParts = (core: Core, state: RequestState) => ({
  tools: toolsNotingRefusals(core, state),
  emit: emitHoldingAfterRefusal(core, state),
  unmade: Effect.sync(() => {
    state.refused = true
  }),
  outOfReach: {
    said: Effect.sync(() => state.outOfReach),
    note: Effect.sync(() => {
      state.outOfReach = true
    }),
  },
  answerTo: (call: ChatToolCall, content: string) => answerAfterTaps(state.taps, call.id, content),
})
