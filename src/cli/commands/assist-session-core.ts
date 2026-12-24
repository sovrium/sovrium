/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one builder window's session holds between frames, and the small
 * steps every frame handler shares: the frames it sends (ready, error,
 * change), its one queue, the model call on the chosen provider, and the
 * provider check before any word of the person's leaves.
 *
 * Each choice of AI is answered before the answer to any frame that came
 * after it: the answers wait on `answered`, which each `provider` frame
 * extends with its own check and answer.
 */

import { Effect, Exit, Scope } from 'effect'
import { parseYamlContent } from '@/domain/models/app/app-content-parsing'
import {
  readAppParts,
  resolveEntity,
  resolveField,
} from '@/domain/models/app/edit-operation-app-parts-service'
import { logError } from '@/infrastructure/logging/logger'
import { earlierMessages, type Exchange } from './assist-conversation'
import { providerPlaceOf, type BuilderErrorWords, type BuilderLocale } from './assist-provider'
import { exchangesAnsweredBy, type Replay } from './assist-replay'
import { redact, type Transcript } from './assist-transcript'
import type { ConsentBook } from './assist-consent'
import type { History } from './assist-history'
import type { BuilderAppIdentity } from './assist-identity'
import type { LastWrite } from './assist-tools'
import type { AiService, ChatMessage, ChatToolCall } from '@/application/ports/services/ai-service'
import type { AssistTools, AssistTurnEvent } from '@/application/use-cases/ai/assist-turn-types'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'
import type { EditOperationResult } from '@/domain/models/api/config/edit-operation-result'

/** The provider the person chose, as its frame carries it; a `null` frame names none. */
export type ChosenProvider = NonNullable<
  Extract<BuilderInboundFrame, { type: 'provider' }>['provider']
>

/** A frame the builder writes, without `v` and `k`. */
export type OutFrame = Readonly<Record<string, unknown>> & { readonly type: string }

/** What going back to a checkpoint answers, and whether the file was put back. */
export interface RestoreOutcome {
  readonly answer: OutFrame | undefined
  readonly restored: boolean
}

/** What one window's session is handed. */
export interface AssistSessionContext {
  readonly tools: AssistTools
  /** What the last write replaced, filled by the tools. */
  readonly last: LastWrite
  readonly history: History
  readonly locale: BuilderLocale
  /** The app's name and logo when the window opened. */
  readonly identity: BuilderAppIdentity
  /** The app's name and logo as the file declares them now, after a rename or a going back. */
  readonly readIdentity: () => Promise<BuilderAppIdentity>
  /** Write the app's display name by hand, through the `set_brand` operation. */
  readonly setBrand: (args: { readonly name: string }) => Promise<EditOperationResult>
  readonly transcript: Transcript
  readonly send: (frame: OutFrame) => void
  /** Answer the History or Context tab, at once. */
  readonly read: (what: 'history' | 'context', id: string) => OutFrame
  /** Undo one change, or go back to a checkpoint (both may ask for consent). */
  readonly undo: (
    changeId: string,
    consentedPlanHash?: string | undefined
  ) => Promise<OutFrame | undefined>
  readonly restore: (
    checkpointId: string,
    consentedPlanHash?: string | undefined
  ) => Promise<RestoreOutcome>
  /** The window's plans waiting for the person, shared with undo and restore. */
  readonly consents: ConsentBook
  /** The app's previous conversation, read when the window opened; none when it has none. */
  readonly replay?: Replay | undefined
}

/** A request the session keeps, between its frames. */
export interface RequestState {
  readonly turnId: string
  readonly text: string
  changes: ReadonlyArray<string>
  messages: ReadonlyArray<ChatMessage>
  malformed: number
  /** The call a stop or a confirmation card left unmade. */
  held: ChatToolCall | undefined
  stopped: boolean
  /** Cancels the run in progress: the model call in flight, never a write already started. */
  cancel: AbortController
  /** The checkpoint made before the request, when the app could be read. */
  checkpointId: string | undefined
  /** The builder's last words for it, redacted: what the next request is reminded of. */
  said: string | undefined
  /** Each change card it made. */
  cards: ReadonlyArray<string>
  /** Whether a later request is reminded of it: not once the person chose an AI at another place. */
  reminds: boolean
  /** How many messages of earlier exchanges `messages` carries, just after the system prompt. */
  earlier: number
  /** Where the AI its messages were made for answers (`providerPlaceOf`). */
  place: string
  /** The open question over an operation's choices: a tap answers it with one label. */
  question: { readonly id: string; readonly choices: ReadonlyArray<AssistChoice> } | undefined
  /** An operation answered `refused` in it: with no change, the builder says nothing changed. */
  refused: boolean
  /** An operation answered `out-of-reach` in it: no write is made after it, whatever pauses. */
  outOfReach: boolean
  /** The model's words held after a refusal while nothing has changed: said at the end. */
  heldWords: ReadonlyArray<string>
  /** Set when no AI may be used any more: a cancelled run then ends `no-provider`, not stopped. */
  dropped?: boolean
}

/** A request as it starts: nothing changed, held, asked or refused yet. */
export const freshRequest = (turnId: string, text: string): RequestState => ({
  turnId,
  text,
  changes: [],
  messages: [],
  malformed: 0,
  held: undefined,
  stopped: false,
  cancel: new AbortController(),
  checkpointId: undefined,
  said: undefined,
  cards: [],
  reminds: true,
  earlier: 0,
  place: '',
  question: undefined,
  refused: false,
  outOfReach: false,
  heldWords: [],
})

/** One reading an operation offered, with the complete call it stands for. */
export type AssistChoice = NonNullable<
  Extract<EditOperationResult, { readonly status: 'refused' }>['choices']
>[number]

/**
 * The provider in use, with the scope its model lives in. A provider on this
 * computer has no service until its check passes, then one at the address the
 * check named; an address no call may be made at never has one.
 */
export interface ProviderHold {
  readonly provider: ChosenProvider
  service: (typeof AiService)['Service'] | undefined
  scope: Scope.Closeable | undefined
  /** The address the service calls, when it is on this computer: the one its check named. */
  calledAt: string | undefined
  /** What answered the local model's check, once it did. */
  version: string | undefined
  /** Why the choice may not be used, when its check refused it. */
  refused: 'provider-unreachable' | 'endpoint-untrusted' | undefined
}

/** The state one window's session keeps between frames. */
export interface Core {
  readonly context: AssistSessionContext
  readonly requests: Map<string, RequestState>
  hold: ProviderHold | undefined
  /** The name and logo `ready` carries, read again after a rename or a going back. */
  identity: BuilderAppIdentity
  locale: BuilderLocale
  queue: Promise<void>
  /** Settles once every choice of AI received so far is answered; never rejects. */
  answered: Promise<void>
  closing: boolean
  /** Whether a request is reminded of the previous conversation: not once the person chose an AI at another place. */
  replayReminds: boolean
  /** Where the AI dropped by a `null` choice answered, until another AI is chosen. */
  placeDropped: string | undefined
}

/** A configuration text as parsed, or nothing when it does not parse. */
const parsedOrNothing = (text: string | undefined): unknown => {
  if (text === undefined) return undefined
  try {
    return parseYamlContent(text, Bun.YAML)
  } catch {
    return undefined
  }
}

/**
 * Whether the app has a kind of thing or a detail called `name`: as it was
 * when the request began, or as the builder's last write left it.
 */
export const knowsNow =
  (core: Core) =>
  (name: string): boolean =>
    [core.context.history.namesAsOf(), parsedOrNothing(core.context.last.after)]
      .map((parsed) => readAppParts(parsed))
      .some(
        (parts) =>
          'entity' in resolveEntity(parts, name) ||
          parts.entities.some((entity) => resolveField(entity, name) !== undefined)
      )

/** Close the scope a provider's model lives in, when it has one. */
export const releaseHold = (hold: ProviderHold | undefined): void => {
  if (hold?.scope !== undefined) void Effect.runPromise(Scope.close(hold.scope, Exit.void))
}

/** Where the AI in use answers; none before the person chose one. */
export const placeInUse = (core: Core): string | undefined =>
  core.hold === undefined ? undefined : providerPlaceOf(core.hold.provider)

/** No later request is reminded of the window's earlier exchanges: the person chose an AI at another place. */
export const forgetEarlier = (core: Core): void => {
  core.replayReminds = false
  core.requests.forEach((state) => {
    state.reminds = false
  })
}

/**
 * The previous conversation's exchanges, each for the AI that answered it
 * alone: after a change of AI they are shown to the person and never sent.
 */
const replayedFor = (core: Core): readonly Exchange[] => {
  const { replay } = core.context
  if (!core.replayReminds || replay === undefined) return []
  return exchangesAnsweredBy(replay, placeInUse(core))
}

/**
 * The earlier exchanges a new request is reminded of, read for the AI in use
 * now; the request is noted as made for that AI, reminding later ones.
 */
export const rememberedFor = (core: Core, state: RequestState): readonly Exchange[] => {
  state.reminds = true
  state.place = placeInUse(core) ?? ''
  const window = [...core.requests.values()]
    .filter((request) => request !== state && request.reminds)
    .map((request) => ({ person: request.text, said: request.said, cards: request.cards }))
  const earlier = [...replayedFor(core), ...window]
  state.earlier = earlierMessages(earlier).length
  return earlier
}

/**
 * A waiting request's messages for the AI in use: made for another place,
 * they lose the earlier exchanges they opened with and keep the request's own.
 */
export const messagesInUse = (core: Core, state: RequestState): ReadonlyArray<ChatMessage> => {
  const place = placeInUse(core) ?? state.place
  if (place !== state.place) {
    state.messages = [...state.messages.slice(0, 1), ...state.messages.slice(1 + state.earlier)]
    state.earlier = 0
    state.place = place
  }
  return state.messages
}

export const sendError = (core: Core, words: BuilderErrorWords, turnId?: string): void => {
  core.context.send({ type: 'error', ...(turnId === undefined ? {} : { turnId }), ...words })
  void core.context.transcript.append({ type: 'error', turnId, text: words.text })
}

export const sendReady = (core: Core): void => {
  const { hold } = core
  core.context.send({
    type: 'ready',
    app: core.identity,
    locale: core.locale,
    provider: hold === undefined ? null : { kind: hold.provider.kind, model: hold.provider.model },
    endpoint: hold?.version === undefined ? null : { version: hold.version },
  })
}

/** Read the app's name and logo again, then say them in a new `ready`. */
export const sendReadyAgain = async (core: Core): Promise<void> => {
  core.identity = await core.context.readIdentity()
  sendReady(core)
}

/** Run `job` in turn, once every choice of AI received before it is answered. */
export const enqueue = (core: Core, job: () => Promise<void>): void => {
  const { answered } = core
  core.queue = core.queue
    .then(async () => answered)
    .then(job)
    .catch((cause: unknown) => {
      logError('[assist] a request failed', cause)
    })
}

/** Send `frame` once every choice of AI received before it is answered. */
export const sendAfterChoices = (core: Core, frame: () => OutFrame): void => {
  const { answered } = core
  void answered.then(() => {
    core.context.send(frame())
  })
}

/** A change card, kept in the History tab with what it replaced. */
export const sendChange = (
  core: Core,
  turnId: string,
  text: string,
  showPath: string | undefined
) => {
  const { history, last } = core.context
  const changeId = crypto.randomUUID()
  if (last.before !== undefined && last.after !== undefined)
    history.change(changeId, text, last.before, last.after)
  core.context.send({
    type: 'change',
    turnId,
    changeId,
    text: text.slice(0, 500),
    ...(showPath === undefined ? {} : { show: { path: showPath } }),
    touchedData: false,
    undoable: true,
  })
}

/** A card the person said no to: nothing is written, and the request it paused ends there. */
export const settleDecline = (core: Core, planId: string): void => {
  const plan = core.context.consents.decline(planId)
  const state = plan?.turnId === undefined ? undefined : core.requests.get(plan.turnId)
  if (state === undefined || state.stopped) return
  state.held = undefined
  core.context.send({ type: 'done', turnId: state.turnId })
}

/** Keep what a request said and changed, for the requests after it. */
const remember = (core: Core, turnId: string, event: AssistTurnEvent): void => {
  const state = core.requests.get(turnId)
  if (state === undefined) return
  if (event.type === 'content') state.said = redact(event.text)
  if (event.type === 'change') state.cards = [...state.cards, event.text]
}

/**
 * Where the AI that is running request `turnId` answers: the place its
 * messages were made for just before the run, kept when the person chooses
 * another AI meanwhile. None before any run.
 */
export const placeOfRun = (core: Core, turnId: string): string | undefined => {
  const place = core.requests.get(turnId)?.place
  return place === undefined || place === '' ? undefined : place
}

export const emitFor =
  (core: Core, turnId: string) =>
  (event: AssistTurnEvent): Effect.Effect<void> =>
    Effect.sync(() => {
      remember(core, turnId, event)
      if (event.type === 'change') sendChange(core, turnId, event.text, event.showPath)
      else core.context.send({ ...event, turnId })
      void core.context.transcript.append({
        type: event.type,
        turnId,
        text: event.type === 'progress' ? undefined : event.text,
        ...(event.type === 'content' ? { place: placeOfRun(core, turnId) } : {}),
        ...(event.type === 'change'
          ? { show: event.showPath, checkpointId: core.requests.get(turnId)?.checkpointId }
          : {}),
      })
    })
