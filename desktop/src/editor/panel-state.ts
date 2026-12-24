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
import type {
  CardAnswer,
  ContextFrame,
  ConversationFrame,
  HistoryFrame,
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
  readonly items: readonly TranscriptItem[]
  /** A request is running, from the person's send to `done`, `stopped` or `error`. */
  readonly busy: boolean
  /** The request running, once a frame of it named it. */
  readonly turnId: string | undefined
  /** The words of the last request sent, put back in the box if it fails. */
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
}

/** Which card an answer settles. */
export type CardKey =
  { readonly questionId: string } | { readonly planId: string } | { readonly changeId: string }

export type PanelEvent =
  | { readonly kind: 'frame'; readonly frame: PanelBuilderFrame }
  | { readonly kind: 'draft'; readonly text: string }
  /** The person sent words: a request, or the reply to a question. */
  | { readonly kind: 'sent'; readonly text: string; readonly inReplyTo?: string }
  /** The builder did not take what was sent. */
  | { readonly kind: 'send-failed' }
  | { readonly kind: 'answered'; readonly card: CardKey; readonly answer: CardAnswer }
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
  items: [],
  busy: false,
  turnId: undefined,
  request: undefined,
  draft: '',
  context: IDLE_READ,
  history: IDLE_READ,
  conversation: IDLE_READ,
  sent: 0,
  rename: IDLE_RENAME,
  paneSignIn: 'clear',
}

const matchesCard = (item: TranscriptItem, card: CardKey): boolean => {
  if ('questionId' in card) return item.type === 'question' && item.questionId === card.questionId
  if ('planId' in card) return item.type === 'confirm' && item.planId === card.planId
  return item.type === 'change' && item.changeId === card.changeId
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
 * keeps its page, and goes back to its checkpoint while it is kept, never by
 * undo.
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
          undoable: false,
          earlier: { checkpointId: entry.checkpointId },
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
 * The request is over: no step spins, and the box takes back a stopped or
 * failed request if it is empty.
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

const onFrame = (state: PanelState, frame: PanelBuilderFrame): PanelState => {
  switch (frame.type) {
    case 'ready':
      return { ...state, ready: frame }
    case 'progress':
      return running({ ...state, items: withProgress(state.items, frame) }, frame.turnId)
    case 'plan':
      // No longer sent by the builder; one from an earlier build draws nothing.
      return running(state, frame.turnId)
    case 'content':
    case 'question':
    case 'confirm':
    case 'change':
      return running({ ...state, items: [...state.items, frame] }, frame.turnId)
    // The message says the request is back in the box only when the box took it back:
    // not when the person typed meanwhile, nor for a stop replayed at the next start.
    case 'stopped':
      return settle(
        { ...state, items: [...state.items, { ...frame, requestBack: takesBack(state) }] },
        true
      )
    case 'error':
      return settle({ ...state, items: [...state.items, frame] }, true)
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
      }
    }
    case 'send-failed':
      return settle(state, true)
    case 'answered':
      return {
        ...state,
        items: state.items.map((item) =>
          matchesCard(item, event.card) ? { ...item, answer: event.answer } : item
        ),
      }
    case 'reading':
      return { ...state, [event.what]: { id: event.id, state: { kind: 'reading' } } }
    case 'rename-opened':
      return { ...state, rename: IDLE_RENAME }
    case 'renaming':
      return { ...state, rename: { id: event.id, state: { kind: 'saving' } } }
    case 'rename-failed':
      return { ...state, rename: { id: undefined, state: { kind: 'refused', text: event.text } } }
    case 'pane-sign-in':
      return event.state === state.paneSignIn ? state : { ...state, paneSignIn: event.state }
  }
}
