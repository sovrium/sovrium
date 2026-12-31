/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { actAndRecord, chargedSteps, type AgentProgress } from './agent-actions'
import { failed, maxStepsReached, sendEnd, type AgentEnd } from './agent-ends'
import { agentActionOf, type AgentAction } from './agent-tools'
import {
  CREDENTIAL_REFUSED,
  KEY_ON_SECRET_REFUSED,
  keyOnTypedField,
  misplacedCredential,
} from './agent-typing-rules'
import { callTooLong, refusalBeforePlaying, refusedCall } from './model-text-check'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type {
  BrowserLeft,
  BrowserLocator,
  BrowserPinnedTarget,
  BrowserSession,
  BrowserTurnTarget,
} from '@/application/ports/services/browser-driver'

/**
 * A turn that types a credential is one gesture, and the document it types
 * into is never shown again to the model that played it (the seal).
 *
 * From the first credential the turn names, it may hold only fills, choices
 * and ticks, and at most one last click, key or address. Everything is
 * decided before the first credential is typed: what the model wrote, the
 * turn's shape, and every element and address it names, each found then and
 * acted on as it was found. Then the gesture is played, and the document is
 * left: by the gesture, or by opening its address anew. The model is told
 * only that the credential was typed and whether the page was left, and is
 * next shown the page that opened.
 */

/** What one call of a turn led to. */
export interface TurnState {
  readonly progress: AgentProgress
  readonly results: readonly string[]
  readonly stopped: boolean
}

export type CallOutcome = { readonly end: AgentEnd } | { readonly state: TurnState }

/** What a typing turn is played with. `credentials` maps each name to its value. */
export interface TypingTurnInput {
  readonly session: BrowserSession
  readonly credentials: Readonly<Record<string, string>>
  /** The hosts each credential belongs to; a credential not listed belongs to every host. */
  readonly credentialHosts?: Readonly<Record<string, readonly string[]>>
  readonly maxSteps: number
  readonly stepTimeoutMs: number
}

/** The verbs a typing turn may hold from its first credential on. */
const TYPING_TOOLS: ReadonlySet<string> = new Set([
  'browser_fill',
  'browser_select',
  'browser_check',
])

/** The verbs that may end it: the one call that sends or leaves. */
const ENDING_TOOLS: ReadonlySet<string> = new Set([
  'browser_click',
  'browser_press',
  'browser_goto',
])

const SHAPE_REFUSED =
  'error: from the call that types a credential on, a turn holds only browser_fill, browser_select and browser_check calls, and at most one last browser_click, browser_press or browser_goto; this turn was not played and nothing was typed'

const NOT_PLAYED = 'skipped: this turn types a credential, and it was not played'

const WITH_GESTURE = 'played with the credential, as one gesture'

/** Whether `call` is a fill naming one of the agent's credentials. */
export const isTypingCall = (call: ChatToolCall, credentials: readonly string[]): boolean => {
  const action = agentActionOf(call, credentials)
  return !('error' in action) && action.tool === 'browser_fill' && 'credential' in action.fill
}

/** The turn's results: `error` for the call at `index`, every other one not played. */
const refusedAt = (state: TurnState, count: number, index: number, error: string): CallOutcome => ({
  state: {
    ...state,
    stopped: true,
    results: [
      ...state.results,
      ...Array.from({ length: count }, (_, i) => (i === index ? error : NOT_PLAYED)),
    ],
  },
})

/** Whether the calls make one gesture: typing calls, then at most one last call that sends or leaves. */
const isGestureShape = (actions: readonly AgentAction[]): boolean =>
  actions.every(
    (action, i) =>
      TYPING_TOOLS.has(action.tool) || (i === actions.length - 1 && ENDING_TOOLS.has(action.tool))
  )

/** The element each action names, by its position among the turn's elements. */
const targetsOf = (actions: readonly AgentAction[]) =>
  actions.flatMap((action, call) =>
    'target' in action && action.target !== undefined
      ? [
          {
            call,
            turnTarget: {
              target: action.target,
              uncovered: action.tool === 'browser_click' || action.tool === 'browser_fill',
            } satisfies BrowserTurnTarget,
          },
        ]
      : []
  )

/** `action` acting on the element kept at `pinned`. */
const pinnedAction = (action: AgentAction, pinned: number | undefined): AgentAction =>
  pinned === undefined || !('target' in action) || action.target === undefined
    ? action
    : { ...action, target: { ...action.target, pinned } satisfies BrowserLocator }

/** The first end a call reaches by holding a secret typed in the run, before anything is played. */
const heldSecretEnd = (
  session: BrowserSession,
  progress: AgentProgress,
  calls: readonly ChatToolCall[]
): Effect.Effect<AgentEnd | undefined> => {
  const [call, ...rest] = calls
  if (call === undefined) return Effect.undefined
  return Effect.flatMap(refusalBeforePlaying(session, progress, call), (refused) =>
    refused === undefined
      ? heldSecretEnd(session, progress, rest)
      : Effect.succeed(failed(refused.progress, refused.code, refused.error))
  )
}

/**
 * Remember what the turn writes, then refuse a credential it names whose
 * value the run already wrote, this turn's calls included: nothing is typed.
 */
const writtenBeforeEnd = (
  input: TypingTurnInput,
  progress: AgentProgress,
  calls: readonly ChatToolCall[],
  actions: readonly AgentAction[]
) =>
  Effect.gen(function* () {
    yield* Effect.forEach(calls, (call, i) =>
      input.session.rememberWritten(progress.steps + 1 + i, call.arguments)
    )
    const named = actions.flatMap((action, i) =>
      action.tool === 'browser_fill' && 'credential' in action.fill
        ? [{ name: action.fill.credential, tool: calls[i]?.name ?? 'browser_fill' }]
        : []
    )
    const written = yield* Effect.forEach(named, (credential) =>
      Effect.map(
        input.session.writtenHolding(input.credentials[credential.name] ?? ''),
        (steps) => ({ tool: credential.tool, steps })
      )
    )
    const first = written.find((entry) => entry.steps.length > 0)
    if (first === undefined) return undefined
    const refused = refusedCall(progress, first.tool, first.steps)
    return failed(refused.progress, refused.code, refused.error, refused.withholdPicture)
  })

/** Where the gesture's elements are kept, or the call whose element or address is not there. */
type Resolved =
  | { readonly call: number; readonly error: string }
  | {
      readonly pins: readonly { readonly call: number; readonly position: number }[]
      readonly found: readonly BrowserPinnedTarget[]
    }

/** Find every element and address the gesture names, before anything is typed. */
const missingOf = (input: TypingTurnInput, actions: readonly AgentAction[]) =>
  Effect.gen(function* (): Effect.fn.Return<Resolved> {
    const named = targetsOf(actions)
    const pinned = yield* Effect.result(
      input.session.pinTargets(
        named.map((entry) => entry.turnTarget),
        input.stepTimeoutMs
      )
    )
    if (pinned._tag === 'Failure') return { call: 0, error: pinned.failure.message } as const
    if ('missing' in pinned.success) {
      return {
        call: named[pinned.success.missing]?.call ?? 0,
        error: pinned.success.failure.message,
      } as const
    }
    const last = actions.at(-1)
    if (last?.tool === 'browser_goto') {
      const checked = yield* Effect.result(input.session.checkAddress(last.url))
      if (checked._tag === 'Failure') {
        return { call: actions.length - 1, error: checked.failure.message } as const
      }
    }
    const { found } = pinned.success
    return {
      pins: named.map((entry, position) => ({ call: entry.call, position })),
      found,
    } as const
  })

/** What playing the gesture came to: an end, or the progress and each played call's result. */
type Gesture =
  | { readonly end: AgentEnd }
  | { readonly progress: AgentProgress; readonly contents: readonly string[] }

/** The gesture to play: the calls, their checked actions, and where each element was kept. */
interface GesturePlan {
  readonly input: TypingTurnInput
  readonly calls: readonly ChatToolCall[]
  readonly actions: readonly AgentAction[]
  readonly pins: readonly { readonly call: number; readonly position: number }[]
}

/** Play the gesture from call `index`, each element as it was found; stops at its first failed action. */
const playGesture = (
  plan: GesturePlan,
  sofar: { readonly progress: AgentProgress; readonly contents: readonly string[] },
  index = 0
): Effect.Effect<Gesture> => {
  const action = plan.actions[index]
  const call = plan.calls[index]
  if (action === undefined || call === undefined) return Effect.succeed(sofar)
  const pinned = plan.pins.find((pin) => pin.call === index)?.position
  return Effect.flatMap(
    actAndRecord(plan.input, sofar.progress, pinnedAction(action, pinned)),
    (acted): Effect.Effect<Gesture> => {
      const end = sendEnd(acted.progress, call, acted.sends)
      if (end !== undefined) return Effect.succeed({ end })
      const next = { progress: acted.progress, contents: [...sofar.contents, acted.content] }
      return acted.failedAction ? Effect.succeed(next) : playGesture(plan, next, index + 1)
    }
  )
}

/**
 * The checks on the turn as written, before anything is asked of the page: a
 * call that cannot be acted on, a call too long, a turn of another shape.
 * Answers the checked actions, or the refusal the model reads.
 */
const checkedTurn = (
  state: TurnState,
  calls: readonly ChatToolCall[],
  names: readonly string[]
): { readonly actions: readonly AgentAction[] } | { readonly refused: CallOutcome } => {
  const parsed = calls.map((call) => agentActionOf(call, names))
  const invalid = parsed.findIndex((action) => 'error' in action)
  const invalidAction = parsed[invalid]
  if (invalidAction !== undefined && 'error' in invalidAction) {
    return { refused: refusedAt(state, calls.length, invalid, `error: ${invalidAction.error}`) }
  }
  const actions = parsed.filter((action): action is AgentAction => !('error' in action))
  const tooLong = calls.map((call) => callTooLong(call))
  const longAt = tooLong.findIndex((why) => why !== undefined)
  if (longAt !== -1) {
    return { refused: refusedAt(state, calls.length, longAt, `error: ${tooLong[longAt] ?? ''}`) }
  }
  return isGestureShape(actions)
    ? { actions }
    : { refused: refusedAt(state, calls.length, 0, SHAPE_REFUSED) }
}

/** What the model reads of the gesture: only that it typed and whether the page was left. */
const gestureResults = (
  left: BrowserLeft,
  actions: readonly AgentAction[],
  contents: readonly string[]
): readonly string[] =>
  left === 'not-typed'
    ? actions.map((_, i) => contents[i] ?? NOT_PLAYED)
    : actions.map((_, i) =>
        i === 0
          ? `the credential was typed; ${left === 'left' ? 'the page was left' : 'nothing in this turn left the page, so its address was opened anew'}`
          : WITH_GESTURE
      )

/** `played`, the gesture from `before` on recorded as one the model is told nothing of. */
const sealedProgress = (
  before: AgentProgress,
  played: AgentProgress,
  of: number
): AgentProgress => ({
  ...played,
  sealed: [
    ...(played.sealed ?? []),
    { from: before.steps + 1, played: played.steps - before.steps, of },
  ],
})

/** Play the gesture, then leave the document it typed into. */
const playAndLeave = (plan: GesturePlan, state: TurnState) =>
  Effect.gen(function* () {
    const played = yield* playGesture(plan, { progress: state.progress, contents: [] })
    if ('end' in played) return { end: played.end } satisfies CallOutcome
    const last = plan.actions.at(-1)
    const awaitLeave = last !== undefined && ENDING_TOOLS.has(last.tool)
    const { session, stepTimeoutMs } = plan.input
    const left = yield* Effect.result(session.leaveTyped(awaitLeave, stepTimeoutMs))
    if (left._tag === 'Failure') {
      const error = yield* session.hideSecrets(left.failure.message)
      return { end: failed(played.progress, left.failure.code, error) } satisfies CallOutcome
    }
    const results = gestureResults(left.success, plan.actions, played.contents)
    const progress =
      left.success === 'not-typed'
        ? played.progress
        : sealedProgress(state.progress, played.progress, plan.actions.length)
    return {
      state: {
        progress,
        results: [...state.results, ...results],
        stopped: true,
      },
    } satisfies CallOutcome
  })

/**
 * Play a turn from its first credential on (`calls`), as one gesture. Ends
 * the loop on what the model wrote, on a send held or refused, or when the
 * document typed into cannot be left; otherwise answers the turn's results.
 */
export const playTypingTurn = Effect.fn('automations.browser-agent-typing-turn')(function* (
  input: TypingTurnInput,
  state: TurnState,
  calls: readonly ChatToolCall[]
) {
  const { progress } = state
  const held = yield* heldSecretEnd(input.session, progress, calls)
  if (held !== undefined) return { end: held } satisfies CallOutcome
  const checked = checkedTurn(state, calls, Object.keys(input.credentials))
  if ('refused' in checked) return checked.refused
  const { actions } = checked
  if (chargedSteps(progress) + actions.length > input.maxSteps) {
    return { end: maxStepsReached(input.maxSteps, progress) } satisfies CallOutcome
  }
  const wrote = yield* writtenBeforeEnd(input, progress, calls, actions)
  if (wrote !== undefined) return { end: wrote } satisfies CallOutcome
  const resolved = yield* missingOf(input, actions)
  if ('error' in resolved) {
    return refusedAt(state, calls.length, resolved.call, `error: ${resolved.error}`)
  }
  const misplaced = misplacedCredential(input, actions, resolved.pins, resolved.found)
  if (misplaced !== undefined) {
    // The model is told nothing: a second turn would let it learn where each credential is typed.
    const refused = refusedCall(progress, calls[misplaced.call]?.name ?? 'browser_fill')
    return {
      end: failed(refused.progress, CREDENTIAL_REFUSED, misplaced.error),
    } satisfies CallOutcome
  }
  if (keyOnTypedField(actions, resolved.pins, resolved.found)) {
    return refusedAt(state, calls.length, actions.length - 1, `error: ${KEY_ON_SECRET_REFUSED}`)
  }
  return yield* playAndLeave({ input, calls, actions, pins: resolved.pins }, state)
})
