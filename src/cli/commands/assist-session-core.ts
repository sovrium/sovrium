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
import {
  readAppParts,
  resolveEntity,
  resolveField,
} from '@/domain/models/app/edit-operation-app-parts-service'
import { logError } from '@/infrastructure/logging/logger'
import { withinOneChange } from './app-prelude-record-counts'
import { earlierMessages, type Exchange } from './assist-conversation'
import { requestEndWords, type RequestEnd } from './assist-failure-words'
import { providerPlaceOf, type BuilderLocale } from './assist-provider'
import { exchangesAnsweredBy, type Replay } from './assist-replay'
import { redact, type Transcript } from './assist-transcript'
import type { TakenByWrite } from './app-prelude-dropped-data'
import type { ConsentBook } from './assist-consent'
import type { BuilderErrorWords } from './assist-error-words'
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

/** What going back to before a change answers, and whether the app was put back. */
export interface RestoreOutcome {
  readonly answer: OutFrame
  readonly restored: boolean
}

/** What one window's session is handed. */
export interface AssistSessionContext {
  readonly tools: AssistTools
  /** How the app was before the last write, filled by the tools. */
  readonly last: LastWrite
  readonly history: History
  readonly locale: BuilderLocale
  /** The app's name and logo when the window opened. */
  readonly identity: BuilderAppIdentity
  /** The app's name and logo as the file declares them now, after a rename or a going back. */
  readonly readIdentity: () => Promise<BuilderAppIdentity>
  /** Write the app's display name by hand, through the `set_brand` operation. */
  readonly setBrand: (
    args: { readonly name: string },
    keepTaken: (taken: TakenByWrite) => Promise<void>
  ) => Promise<EditOperationResult>
  readonly transcript: Transcript
  readonly send: (frame: OutFrame) => void
  /** Answer the History or Context tab, at once. */
  readonly read: (what: 'history' | 'context', id: string) => OutFrame
  /** Go back to before a change; it always asks first. */
  readonly restore: (
    checkpointId: string,
    consentedPlanHash?: string | undefined
  ) => Promise<RestoreOutcome>
  /** The window's plans waiting for the person, shared with going back. */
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
  /** The choices the person tapped for the call the request goes on from, oldest first. */
  taps: ReadonlyArray<{ readonly label: string; readonly call: ChatToolCall }>
  /** A call of it made no change (refused, already so, no such tool): with no change at all, the builder says so. */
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
  said: undefined,
  cards: [],
  reminds: true,
  earlier: 0,
  place: '',
  question: undefined,
  taps: [],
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
  /** The requests a frame ended since they last ran: a failure after that ends none twice. */
  readonly ended: Set<string>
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

/**
 * Whether the app has a kind of thing or a detail called `name`: as it was
 * when the request began, or as the builder's last write left it.
 */
export const knowsNow =
  (core: Core) =>
  (name: string): boolean =>
    [core.context.history.namesAsOf(), core.context.last.app]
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

/** Keep an error the person was told; that it could not be kept has no other end to be said in. */
const keepError = (core: Core, turnId: string | undefined, text: string): void => {
  core.context.transcript.append({ type: 'error', turnId, text }).catch((cause: unknown) => {
    logError('[assist] an error could not be kept in the conversation', cause)
  })
}

/** Say an error outside any request, or that ends `turnId`; one of a run is `endOnError`. */
export const sendError = (core: Core, words: BuilderErrorWords, turnId?: string): void => {
  core.context.send({ type: 'error', ...(turnId === undefined ? {} : { turnId }), ...words })
  keepError(core, turnId, words.text)
}

/**
 * End request `turnId` on an error: the only way one does, so its words always
 * follow what the request itself already changed.
 */
export const endOnError = (core: Core, turnId: string, end: RequestEnd): void => {
  const words = requestEndWords(end, core.locale, {
    cards: core.requests.get(turnId)?.cards ?? [],
    sent: placeOfRun(core, turnId) !== undefined,
  })
  core.context.send({ type: 'error', turnId, ...words })
  keepError(core, turnId, words.text)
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

/**
 * Run `job` in turn, once every choice of AI received before it is answered. Its
 * readings of the app's database wait once for one that does not answer.
 */
export const enqueue = (core: Core, job: () => Promise<void>): void => {
  const { answered } = core
  core.queue = core.queue
    .then(async () => answered)
    .then(async () => withinOneChange(job))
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

/** A change card, listed in History with its way back first; answers the change's id. */
const sendChange = async (
  core: Core,
  turnId: string,
  { text, showPath }: Extract<AssistTurnEvent, { readonly type: 'change' }>
): Promise<string> => {
  const { history, last } = core.context
  const changeId = last.id ?? crypto.randomUUID()
  await history.change(changeId, text, last.before, last.taken)
  core.context.send({
    type: 'change',
    turnId,
    changeId,
    text: text.slice(0, 500),
    ...(showPath === undefined ? {} : { show: { path: showPath } }),
    touchedData: false,
  })
  return changeId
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

/** Say an event of a request and keep it in the conversation: one that cannot be kept ends the run. */
export const emitFor =
  (core: Core, turnId: string) =>
  (event: AssistTurnEvent): Effect.Effect<void> =>
    Effect.tryPromise(async () => {
      remember(core, turnId, event)
      const changed =
        event.type === 'change'
          ? { show: event.showPath, changeId: await sendChange(core, turnId, event) }
          : {}
      if (event.type !== 'change') core.context.send({ ...event, turnId })
      await core.context.transcript.append({
        type: event.type,
        turnId,
        text: event.type === 'progress' ? undefined : event.text,
        ...(event.type === 'content' ? { place: placeOfRun(core, turnId) } : {}),
        ...changed,
      })
    }).pipe(Effect.orDie)
