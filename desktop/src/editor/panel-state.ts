/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The panel's state, and the one pure function that moves it: the builder's
 * frames, in the order they arrive, plus what the person did in the panel.
 *
 * The panel draws the frames; it never re-derives a plan, a count or a diff
 * (the builder computes, the window stays thin). What is kept here is only
 * what the frames cannot say: whether a request is running, what the person
 * typed, and how they answered a card.
 */

import type { BuilderOutboundFrame } from '@/domain/models/api/config/builder-channel'
import { asksToGoBack } from './model'
import type {
  CardAnswer,
  ContextFrame,
  ConversationFrame,
  HistoryFrame,
  NextStep,
  ReadState,
  ReadyFrame,
  TranscriptItem,
} from './model'

/** Every builder frame, as the panel receives it: the native side removed `k`. */
export type PanelBuilderFrame = BuilderOutboundFrame extends infer F
  ? F extends { readonly k: string }
    ? Omit<F, 'k'>
    : never
  : never

/** A rename the person sent, and how the builder answered it. */
export interface PanelRename {
  readonly id: string | undefined
  readonly state:
    | { readonly kind: 'idle' }
    | { readonly kind: 'saving' }
    | { readonly kind: 'refused'; readonly text: string }
    | { readonly kind: 'written' }
}

/** A read the panel asked for: its id, and what came back for it. */
export interface PanelRead<T> {
  readonly id: string | undefined
  readonly state: ReadState<T>
}

export interface PanelState {
  /** The last `ready`: the app's name and logo, its language, the AI in use. */
  readonly ready: ReadyFrame | undefined
  /**
   * An import from a tool holds the window until its report was read: a `ready` that comes
   * meanwhile waits here, so the panel does not take the window.
   */
  readonly held: { readonly ready: ReadyFrame | undefined } | undefined
  readonly items: readonly TranscriptItem[]
  /** A request is running, from the person's send to `done`, `stopped` or `error`. */
  readonly busy: boolean
  /** The request running, once a frame of it named it. */
  readonly turnId: string | undefined
  /**
   * A going back under way, which the builder answers with nothing until its end: `asked`
   * from the press in History to the card, `agreed` from the person's yes to the app put back.
   * A request can run beside it: the builder takes them one after the other.
   */
  readonly goingBack: GoingBack | undefined
  /** The words of the last request sent, put back in the box if it fails having changed nothing. */
  readonly request: string | undefined
  /** What is in the box. */
  readonly draft: string
  readonly context: PanelRead<ContextFrame>
  readonly history: PanelRead<HistoryFrame>
  /** The app's previous conversation, asked once when the window opens. */
  readonly conversation: PanelRead<ConversationFrame>
  /** How many person messages were sent: their transcript ids. */
  readonly sent: number
  readonly rename: PanelRename
  /**
   * The app window's sign-in, as the native side says it (`pane:sign-in`):
   * refused, the owner's account to make first, or clear.
   */
  readonly paneSignIn: PaneSignIn
  /** The native side has said where the sign-in stands: until then, `clear` is only assumed. */
  readonly signInSaid: boolean
  /** The first next step of the app this window just made, until it is taken, closed or passed. */
  readonly nextStep: NextStep | undefined
}

/** Where a going back stands: what it would change is being read, or the app is being put back. */
export type GoingBack = 'asked' | 'agreed'

/** Which card an answer settles. */
export type CardKey = { readonly questionId: string } | { readonly planId: string }

export type PanelEvent =
  | { readonly kind: 'frame'; readonly frame: PanelBuilderFrame }
  | { readonly kind: 'draft'; readonly text: string }
  /** The person sent words: a request, or the reply to a question. */
  | { readonly kind: 'sent'; readonly text: string; readonly inReplyTo?: string }
  /** The builder did not take what was sent: a new request, or the `answer` to a question. */
  | {
      readonly kind: 'send-failed'
      readonly answer?: { readonly questionId: string; readonly text: string }
    }
  | { readonly kind: 'answered'; readonly card: CardKey; readonly answer: CardAnswer }
  /** The person pressed Go back in History, or said yes to its card. */
  | { readonly kind: 'going-back'; readonly step: GoingBack }
  /** The native side did not take it: nothing is under way. */
  | { readonly kind: 'going-back-not-sent' }
  | {
      readonly kind: 'reading'
      readonly what: 'context' | 'history' | 'conversation'
      readonly id: string
    }
  /** The rename form opened: nothing is being saved. */
  | { readonly kind: 'rename-opened' }
  /** The person sent a new name, with the id its answer carries. */
  | { readonly kind: 'renaming'; readonly id: string }
  /** The native side did not take the rename: its sentence, shown as is. */
  | { readonly kind: 'rename-failed'; readonly text: string }
  /** The native side said where the app window's sign-in stands. */
  | { readonly kind: 'pane-sign-in'; readonly state: PaneSignIn }
  /** This window made an app, and `app_create` answered its next step. */
  | { readonly kind: 'app-made'; readonly next: NextStep }
  /** The person took the next step, or closed its line. */
  | { readonly kind: 'next-step-done' }
  /** An import from a tool is on screen: the app it makes waits until it is let go. */
  | { readonly kind: 'ready-held' }
  | { readonly kind: 'ready-let-go' }

/** The pane's sign-in state: refused, the owner's account to make first, or clear. */
export type PaneSignIn = 'refused' | 'first-account' | 'clear'

/** Read one `pane:sign-in` payload strictly: exactly one `state` key, one of three values. */
export const decodePaneSignIn = (payload: unknown): PaneSignIn | undefined => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  const keys = Object.keys(payload)
  if (keys.length !== 1 || keys[0] !== 'state') return undefined
  const { state } = payload as { readonly state: unknown }
  return state === 'refused' || state === 'first-account' || state === 'clear' ? state : undefined
}

const IDLE_READ = { id: undefined, state: { kind: 'idle' } } as const
const IDLE_RENAME: PanelRename = { id: undefined, state: { kind: 'idle' } }

export const INITIAL_PANEL_STATE: PanelState = {
  ready: undefined,
  held: undefined,
  items: [],
  busy: false,
  turnId: undefined,
  goingBack: undefined,
  request: undefined,
  draft: '',
  context: IDLE_READ,
  history: IDLE_READ,
  conversation: IDLE_READ,
  sent: 0,
  rename: IDLE_RENAME,
  paneSignIn: 'clear',
  signInSaid: false,
  nextStep: undefined,
}

/**
 * The new app's first next step, when its line shows: once the native side has said the
 * sign-in is clear. A window with no app has no pane, so all it ever hears of a sign-in is
 * about the app it made, even when that word comes before `app_create` answers.
 */
export const nextStepShown = (state: PanelState): NextStep | undefined =>
  state.signInSaid && state.paneSignIn === 'clear' ? state.nextStep : undefined

const matchesCard = (item: TranscriptItem, card: CardKey): boolean => {
  if ('questionId' in card) return item.type === 'question' && item.questionId === card.questionId
  return item.type === 'confirm' && item.planId === card.planId
}

/** A progress frame replaces the earlier progress of its request, in place. */
const withProgress = (
  items: readonly TranscriptItem[],
  frame: Extract<PanelBuilderFrame, { readonly type: 'progress' }>
): readonly TranscriptItem[] => {
  const earlier = items.findIndex(
    (item) => item.type === 'progress' && item.turnId === frame.turnId
  )
  return earlier === -1
    ? [...items, frame]
    : items.map((item, index) => (index === earlier ? frame : item))
}

/**
 * The previous conversation's entries, as the chat's own items: the person's
 * words, the builder's answers and the change cards. A change shown again
 * keeps its page.
 */
const earlierItems = (entries: ConversationFrame['entries']): readonly TranscriptItem[] =>
  entries.map((entry, index): TranscriptItem => {
    const id = `earlier-${String(index)}`
    switch (entry.kind) {
      case 'message':
        return { type: 'person', id, text: entry.text }
      case 'answer':
        return { type: 'earlier-answer', id, text: entry.text }
      case 'change':
        return {
          v: 1,
          type: 'change',
          changeId: id,
          text: entry.text,
          ...(entry.show === undefined ? {} : { show: entry.show }),
          touchedData: false,
          earlier: true,
        }
    }
  })

/** A step still in progress once its request is over was not done: none is left spinning. */
const stepsSettled = (items: readonly TranscriptItem[]): readonly TranscriptItem[] =>
  items.map((item) =>
    item.type === 'progress' && item.steps.some((step) => step.state === 'doing')
      ? {
          ...item,
          steps: item.steps.map((step) =>
            step.state === 'doing' ? { ...step, state: 'todo' as const } : step
          ),
        }
      : item
  )

/** The box takes the request's words back: it is empty, and a request was sent from it. */
const takesBack = (state: PanelState): boolean => state.draft === '' && state.request !== undefined

/**
 * Whether the request `turnId` already changed the app: one of the change cards
 * is its own. A request no frame named yet changed nothing.
 */
export const changedTheApp = (
  items: readonly TranscriptItem[],
  turnId: string | undefined
): boolean =>
  turnId !== undefined && items.some((item) => item.type === 'change' && item.turnId === turnId)

/**
 * An answer that could not be handed over: its request still waits on the
 * question, open again and saying so. The answer is no longer shown as sent,
 * and a typed one goes back in the box if it is empty. When the request ended
 * meanwhile, its own end said so and nothing is reopened.
 */
const answerNotSent = (
  state: PanelState,
  { questionId, text }: { readonly questionId: string; readonly text: string }
): PanelState => {
  if (!state.busy) return state
  const shownAsSent = state.items.findLastIndex(
    (item) => item.type === 'person' && item.text === text
  )
  const typed = state.items.some(
    (item) =>
      item.type === 'question' && item.questionId === questionId && item.choices.length === 0
  )
  return {
    ...state,
    items: state.items
      .filter((_, index) => index !== shownAsSent)
      .map((item) => {
        if (item.type !== 'question' || item.questionId !== questionId) return item
        const { answer: _answer, ...open } = item
        return { ...open, notSent: true }
      }),
    // A question left open by a request already over had no request running behind it.
    busy: state.turnId !== undefined || state.request !== undefined,
    draft: typed && state.draft === '' ? text : state.draft,
  }
}

/**
 * The request is over: no step spins, and when `putBack` the box takes its
 * words back if it is empty.
 */
const settle = (state: PanelState, putBack: boolean): PanelState => ({
  ...state,
  items: stepsSettled(state.items),
  busy: false,
  turnId: undefined,
  request: undefined,
  draft: putBack && takesBack(state) ? (state.request ?? state.draft) : state.draft,
})

/** A frame of a running request: the builder is at work on it. */
const running = (state: PanelState, turnId: string | undefined): PanelState =>
  turnId === undefined ? state : { ...state, busy: true, turnId }

/**
 * An error, and what it ends. One of a request ends that request. One of no request ends the
 * going back under way and nothing else: a request may run beside it. With none under way, a
 * yes that came too late ends nothing, and any other is the native side's, about the request
 * running, which it does not name.
 */
const onError = (
  state: PanelState,
  frame: Extract<PanelBuilderFrame, { readonly type: 'error' }>
): PanelState => {
  if (frame.turnId === undefined && state.goingBack !== undefined) {
    // Once the person said yes, only the words of the error know whether the app went back.
    const item = state.goingBack === 'asked' ? { ...frame, goingBack: true as const } : frame
    return { ...state, items: [...state.items, item], goingBack: undefined }
  }
  const told = { ...state, items: [...state.items, frame] }
  return frame.turnId === undefined && frame.code === 'consent-expired'
    ? told
    : settle(told, !changedTheApp(state.items, state.turnId))
}

const onFrame = (state: PanelState, frame: PanelBuilderFrame): PanelState => {
  switch (frame.type) {
    // Said again once the app is put back: a going back the person agreed to is over. One only
    // asked for ends on its card: a builder started for it says `ready` first.
    case 'ready':
      return state.held === undefined
        ? {
            ...state,
            ready: frame,
            goingBack: state.goingBack === 'agreed' ? undefined : state.goingBack,
          }
        : { ...state, held: { ready: frame } }
    case 'progress':
      return running({ ...state, items: withProgress(state.items, frame) }, frame.turnId)
    case 'plan':
      // The builder sends none; one in a transcript of another build draws nothing.
      return running(state, frame.turnId)
    case 'confirm':
      return running(
        {
          ...state,
          items: [...state.items, frame],
          goingBack: asksToGoBack(frame) ? undefined : state.goingBack,
        },
        frame.turnId
      )
    case 'content':
    case 'question':
    case 'change':
      return running({ ...state, items: [...state.items, frame] }, frame.turnId)
    // A stopped or failed request goes back in the box only when it changed nothing, so one
    // press of Send never makes the same change twice. The message says it is back only when
    // the box took it: not when the person typed meanwhile, nor for a stop replayed at the
    // next start.
    case 'stopped': {
      const putBack = frame.done.length === 0 && !changedTheApp(state.items, state.turnId)
      const requestBack = putBack && takesBack(state)
      return settle({ ...state, items: [...state.items, { ...frame, requestBack }] }, putBack)
    }
    case 'error':
      return onError(state, frame)
    case 'done':
      return settle(state, false)
    case 'history':
      return frame.id === state.history.id
        ? { ...state, history: { id: frame.id, state: { kind: 'read', value: frame } } }
        : state
    case 'context':
      return frame.id === state.context.id
        ? { ...state, context: { id: frame.id, state: { kind: 'read', value: frame } } }
        : state
    // The check of an own account answers the native side, which asked it: nothing to draw.
    case 'checked':
      return state
    // The app's previous conversation, once, before anything said since.
    case 'conversation':
      return frame.id === state.conversation.id && state.conversation.state.kind === 'reading'
        ? {
            ...state,
            conversation: { id: frame.id, state: { kind: 'read', value: frame } },
            items: [...earlierItems(frame.entries), ...state.items],
          }
        : state
    case 'renamed':
      if (frame.id !== state.rename.id) return state
      return {
        ...state,
        rename: {
          id: frame.id,
          state: frame.ok ? { kind: 'written' } : { kind: 'refused', text: frame.text },
        },
      }
  }
}

/** The panel's next state. A send while a request runs is ignored. */
export const panelReducer = (state: PanelState, event: PanelEvent): PanelState => {
  switch (event.kind) {
    case 'frame':
      return onFrame(state, event.frame)
    case 'draft':
      return { ...state, draft: event.text }
    case 'sent': {
      const reply = event.inReplyTo !== undefined
      if (state.busy && !reply) return state
      const sent = state.sent + 1
      return {
        ...state,
        items: [...state.items, { type: 'person', id: `person-${sent}`, text: event.text }],
        sent,
        busy: true,
        request: reply ? state.request : event.text,
        draft: reply ? state.draft : '',
        nextStep: undefined,
      }
    }
    case 'send-failed':
      return event.answer === undefined ? settle(state, true) : answerNotSent(state, event.answer)
    case 'answered':
      return {
        ...state,
        items: state.items.map((item) =>
          matchesCard(item, event.card) ? { ...item, answer: event.answer } : item
        ),
      }
    case 'going-back':
      return { ...state, goingBack: event.step }
    case 'going-back-not-sent':
      return { ...state, goingBack: undefined }
    case 'reading':
      return { ...state, [event.what]: { id: event.id, state: { kind: 'reading' } } }
    case 'rename-opened':
      return { ...state, rename: IDLE_RENAME }
    case 'renaming':
      return { ...state, rename: { id: event.id, state: { kind: 'saving' } } }
    case 'rename-failed':
      return { ...state, rename: { id: undefined, state: { kind: 'refused', text: event.text } } }
    case 'pane-sign-in':
      return state.signInSaid && event.state === state.paneSignIn
        ? state
        : { ...state, paneSignIn: event.state, signInSaid: true }
    // The answer can come after the panel opened: a person who already wrote is past this step.
    case 'app-made':
      return state.sent > 0 ? state : { ...state, nextStep: event.next }
    case 'next-step-done':
      return { ...state, nextStep: undefined }
    case 'ready-held':
      return state.held === undefined ? { ...state, held: { ready: undefined } } : state
    case 'ready-let-go':
      return state.held === undefined
        ? state
        : { ...state, held: undefined, ready: state.held.ready ?? state.ready }
  }
}
