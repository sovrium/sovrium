/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One builder window's conversation, frame by frame: `hello` and `ready`, the
 * person's provider, each request run on the agent runtime (`assist-turn.ts`),
 * a stop that cancels the model call in flight and "Finish it", a plan only
 * the person may allow (`assist-consent.ts`), the choices they tap
 * (`assist-choices.ts`), and the reads of the History and Context tabs.
 *
 * Requests, finishes and consents run one at a time, in the order they came; a
 * stop and a read are answered at once, so a stop reaches the request it
 * stops.
 */

import { Effect, Exit, Scope } from 'effect'
import { resumeAssistTurn, runAssistTurn } from '@/application/use-cases/ai/assist-turn'
import { logError } from '@/infrastructure/logging/logger'
import { chooseProvider, providerReady, runOn } from './assist-ai-choice'
import {
  askChoices,
  choiceMessages,
  requestTurnParts,
  sayHeldWords,
  sayNothingChanged,
  tappedChoice,
} from './assist-choices'
import { heldPlanOf } from './assist-consent'
import { openingMessages } from './assist-conversation'
import { firstLine, giveUpWords } from './assist-give-up-words'
import { endedBeforeItRan, endedForWantOfAi, rearm } from './assist-no-ai'
import { failureWords } from './assist-provider'
import { onRename } from './assist-rename'
import { conversationEntries } from './assist-replay'
import {
  emitFor,
  enqueue,
  freshRequest,
  knowsNow,
  messagesInUse,
  rememberedFor,
  sendAfterChoices,
  sendError,
  sendReady,
  settleDecline,
  sendReadyAgain,
  type AssistSessionContext,
  type Core,
  type OutFrame,
  type ProviderHold,
  type RestoreOutcome,
  type RequestState,
} from './assist-session-core'
import { redact } from './assist-transcript'
import { builderWords } from './assist-words'
import type { ChatMessage, ChatToolCall } from '@/application/ports/services/ai-service'
import type { AssistTurnOutcome } from '@/application/use-cases/ai/assist-turn-types'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'

export type { AssistSessionContext, OutFrame, RestoreOutcome } from './assist-session-core'

/** The builder's own words for this window, in its language, naming only what the app has. */
const wordsOf = (core: Core) => builderWords(core.locale, knowsNow(core))

/** A stopped request: what is done stays, the rest is listed, with its checkpoint. */
const settleStop = async (
  core: Core,
  state: RequestState,
  call: ChatToolCall | undefined
): Promise<void> => {
  const { context } = core
  state.stopped = true
  const stopped = {
    // Every change card the request made, the one of a write that finished after the stop included.
    done: state.cards.map(firstLine),
    notDone: call === undefined ? [] : [wordsOf(core).step(call)],
  }
  const type = core.closing ? 'interrupted' : 'stopped'
  if (!core.closing) {
    context.history.stopped(`Stopped: ${state.text}`)
    const { checkpointId } = state
    context.send({
      type: 'stopped',
      turnId: state.turnId,
      ...(checkpointId === undefined ? {} : { checkpointId }),
      ...stopped,
    })
  }
  await context.transcript.append({ type, turnId: state.turnId, ...stopped })
}

/**
 * A request whose retries were spent: it ends, in the builder's words (what was
 * understood or what was done, what could not be done, one request to try), and
 * nothing waits.
 */
const giveUp = async (core: Core, state: RequestState): Promise<void> => {
  state.held = undefined
  const text = giveUpWords(core.locale, state.text, state.cards)
  await Effect.runPromise(emitFor(core, state.turnId)({ type: 'content', text }))
  core.context.send({ type: 'done', turnId: state.turnId })
}

/** The person's words for a request that paused: a stop or a card. */
const settlePause = async (
  core: Core,
  state: RequestState,
  pause: Extract<AssistTurnOutcome, { kind: 'paused' }>['pause']
): Promise<void> => {
  const { context } = core
  if (pause.kind === 'gave-up') {
    await giveUp(core, state)
    return
  }
  state.held = pause.call
  if (pause.kind === 'stopped') {
    await sayHeldWords(core, state)
    await settleStop(core, state, pause.call)
    return
  }
  if (pause.kind === 'choices') {
    await askChoices(core, state, pause.result.choices ?? [])
    return
  }
  const card = context.consents.open({
    turnId: state.turnId,
    subject: { source: 'call', call: pause.call },
    ...heldPlanOf(pause.result),
  })
  context.send(card)
  await context.transcript.append({ type: 'confirm', turnId: state.turnId, text: card.text })
}

/** What a request's end, or its pause, says to the person. */
const settle = async (
  core: Core,
  state: RequestState,
  outcome: AssistTurnOutcome | 'cancelled' | undefined
): Promise<void> => {
  if (outcome === undefined) return endedBeforeItRan(core, state)
  if (outcome === 'cancelled') {
    // The person's Stop cancelled the model call in flight: nothing it would have said is sent.
    if (!endedForWantOfAi(core, state)) await settleStop(core, state, undefined)
    return
  }
  if (outcome.kind === 'failed') {
    await sayHeldWords(core, state)
    if (core.hold !== undefined)
      sendError(core, failureWords(outcome.error, core.locale, core.hold.provider), state.turnId)
    return
  }
  state.changes = [...state.changes, ...outcome.changes]
  if (outcome.kind === 'gave-up') {
    await giveUp(core, state)
    return
  }
  if (outcome.kind === 'done') {
    state.held = undefined
    await sayNothingChanged(core, state)
    core.context.send({ type: 'done', turnId: state.turnId })
    return
  }
  state.messages = outcome.messages
  state.malformed = outcome.malformed
  await settlePause(core, state, outcome.pause)
}

const specFor = (core: Core, state: RequestState, messages: ReadonlyArray<ChatMessage>) => ({
  messages,
  ...requestTurnParts(core, state),
  words: wordsOf(core),
  stopRequested: Effect.sync(() => state.stopped || core.closing),
  malformed: state.malformed,
})

/** The answer to a choice's question in other words: the held call is answered with them. */
const answerQuestion = async (
  core: Core,
  hold: ProviderHold,
  known: RequestState,
  { held, text }: { readonly held: ChatToolCall; readonly text: string }
) => {
  const messages: ReadonlyArray<ChatMessage> = [
    ...messagesInUse(core, known),
    { role: 'tool', content: `Not made. The person says: ${text}`, toolCallId: held.id },
  ]
  rearm(known)
  known.malformed = 0
  const turn = runAssistTurn(specFor(core, known, messages))
  await settle(core, known, await runOn(core, hold, turn, known.cancel.signal))
}

/** A tapped choice: its call is made by the builder, then the model says what changed. */
const makeChoice = async (
  core: Core,
  hold: ProviderHold,
  known: RequestState,
  tap: { readonly held: ChatToolCall; readonly label: string; readonly call: ChatToolCall }
) => {
  const messages = choiceMessages(messagesInUse(core, known), tap.held, tap.label, tap.call)
  rearm(known)
  known.malformed = 0
  const turn = resumeAssistTurn(specFor(core, known, messages), tap.call)
  await settle(core, known, await runOn(core, hold, turn, known.cancel.signal))
}

const onMessage = async (core: Core, frame: Extract<BuilderInboundFrame, { type: 'message' }>) => {
  const text = redact(frame.text)
  await core.context.transcript.append({ type: 'message', turnId: frame.id, text })
  const hold = await providerReady(core, frame.id)
  if (hold === undefined) return
  const known = core.requests.get(frame.id)
  if (known?.held !== undefined && !known.stopped) {
    const { held } = known
    const tap = tappedChoice(core, known, frame)
    known.question = undefined
    if (tap === undefined) await answerQuestion(core, hold, known, { held, text })
    else await makeChoice(core, hold, known, { held, ...tap })
    return
  }
  const state = freshRequest(frame.id, text)
  core.requests.set(frame.id, state)
  state.checkpointId = await core.context.history.checkpoint(text)
  // Read after the wait, with no other wait before the call: a change of AI meanwhile is
  // already taken, so the call reaches the AI in use with the exchanges it may be told.
  const earlier = rememberedFor(core, state)
  const messages = openingMessages({
    locale: core.locale,
    app: core.context.history.namesAsOf(),
    earlier,
    text,
  })
  const turn = runAssistTurn(specFor(core, state, messages))
  await settle(core, state, await runOn(core, hold, turn, state.cancel.signal))
}

const onFinish = async (core: Core, turnId: string): Promise<void> => {
  const state = core.requests.get(turnId)
  if (state?.held === undefined || !state.stopped) return
  const hold = await providerReady(core, turnId)
  if (hold === undefined) return
  const call = state.held
  rearm(state)
  const turn = resumeAssistTurn(specFor(core, state, messagesInUse(core, state)), call)
  await settle(core, state, await runOn(core, hold, turn, state.cancel.signal))
}

/** What going back answers; once the file is put back, the app's name is said again. */
const settleRestore = async (core: Core, outcome: RestoreOutcome): Promise<void> => {
  if (outcome.answer !== undefined) core.context.send(outcome.answer)
  if (outcome.restored) await sendReadyAgain(core)
}

const onConsent = async (core: Core, frame: Extract<BuilderInboundFrame, { type: 'consent' }>) => {
  const { context } = core
  const plan = context.consents.spend(frame, Date.now())
  if (plan === undefined) return
  if (plan.subject.source === 'restore') {
    await settleRestore(core, await context.restore(plan.subject.checkpointId, plan.planHash))
    return
  }
  if (plan.subject.source === 'undo') {
    const answer = await context.undo(plan.subject.changeId, plan.planHash)
    if (answer !== undefined) context.send(answer)
    return
  }
  const state = plan.turnId === undefined ? undefined : core.requests.get(plan.turnId)
  const hold = state === undefined ? undefined : await providerReady(core, state.turnId)
  if (state === undefined || hold === undefined) return
  rearm(state)
  const turn = resumeAssistTurn(
    specFor(core, state, messagesInUse(core, state)),
    plan.subject.call,
    plan.planHash
  )
  await settle(core, state, await runOn(core, hold, turn, state.cancel.signal))
}

/**
 * A stop: a request waiting on a card is answered at once, the card withdrawn;
 * a running one is cancelled at once, the model call in flight aborted and a
 * write already started left to finish, then answered with every change it
 * made; one already over is answered nothing.
 */
const onStop = (core: Core, turnId: string): void => {
  const state = core.requests.get(turnId)
  if (state === undefined) return
  const waiting = state.held
  if (waiting === undefined || state.stopped) {
    state.stopped = true
    state.cancel.abort()
    return
  }
  core.context.consents.withdraw(turnId)
  void settleStop(core, state, waiting).catch((cause: unknown) => {
    logError('[assist] a stop could not be answered', cause)
  })
}

/** Answer a frame whose job is a History action, then send what it answers. */
const answerLater = (core: Core, job: () => Promise<OutFrame | undefined>): void => {
  enqueue(core, async () => {
    const answer = await job()
    if (answer !== undefined) core.context.send(answer)
  })
}

type FrameOf<T extends BuilderInboundFrame['type']> = Extract<BuilderInboundFrame, { type: T }>

/**
 * What each frame does. A request, a finish, a consent, an undo, a restore and
 * a rename run in turn, one after the other; a provider, a stop, a read and a decline
 * act at once, so a stop reaches the request it stops. A second `hello` does
 * nothing.
 */
const HANDLERS: {
  readonly [T in BuilderInboundFrame['type']]: (core: Core, frame: FrameOf<T>) => void
} = {
  hello: () => undefined,
  // Not acted on yet: the check mode is a following lane's (the contract's `check`).
  check: () => undefined,
  message: (core, frame) => enqueue(core, async () => onMessage(core, frame)),
  finish: (core, frame) => enqueue(core, async () => onFinish(core, frame.turnId)),
  consent: (core, frame) => enqueue(core, async () => onConsent(core, frame)),
  undo: (core, frame) => answerLater(core, async () => core.context.undo(frame.changeId)),
  restore: (core, frame) =>
    enqueue(core, async () => settleRestore(core, await core.context.restore(frame.checkpointId))),
  rename: (core, frame) => enqueue(core, async () => onRename(core, frame)),
  provider: (core, frame) => chooseProvider(core, frame.provider),
  stop: (core, frame) => onStop(core, frame.turnId),
  decline: (core, frame) => settleDecline(core, frame.planId),
  read: (core, frame) => {
    const { what } = frame
    if (what === 'conversation') {
      answerLater(core, async () => ({
        type: 'conversation',
        id: frame.id,
        entries: conversationEntries(
          await core.context.transcript.lines(),
          core.context.history.keeps
        ),
      }))
      return
    }
    sendAfterChoices(core, () => core.context.read(what, frame.id))
  },
}

const handleFrame = (core: Core, frame: BuilderInboundFrame): void => {
  const handler = HANDLERS[frame.type] as (core: Core, frame: BuilderInboundFrame) => void
  handler(core, frame)
}

/** Open one window's session; feed it each decoded frame. */
export const createAssistSession = (context: AssistSessionContext) => {
  const core: Core = {
    context,
    requests: new Map(),
    hold: undefined,
    identity: context.identity,
    locale: context.locale,
    queue: Promise.resolve(),
    answered: Promise.resolve(),
    closing: false,
    replayReminds: true,
    placeDropped: undefined,
  }
  return {
    ready: (): void => sendReady(core),
    /** Act on one keyed, decoded frame (a second `hello` is ignored). */
    handle: (frame: BuilderInboundFrame): void => handleFrame(core, frame),
    /**
     * The desktop went away: a request in progress stops at once, as Stop does,
     * the model call in flight aborted, and the stop is kept for the next start.
     */
    close: async (): Promise<void> => {
      core.closing = true
      core.requests.forEach((state) => {
        if (state.held !== undefined) return
        state.stopped = true
        state.cancel.abort()
      })
      await core.queue
      const scope = core.hold?.scope
      if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    },
  }
}
