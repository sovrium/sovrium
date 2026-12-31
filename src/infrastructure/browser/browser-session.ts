/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { BrowserFailure, type BrowserSession } from '@/application/ports/services/browser-driver'
import { StepError } from './browser-cdp'
import {
  checkBox,
  clickAt,
  clickElement,
  fillField,
  findClickPoint,
  gotoPage,
  pressKey,
  selectOption,
  uploadFiles,
} from './browser-page-actions'
import { establishedAddress } from './browser-page-address'
import {
  hideTypedSecrets,
  holdsTypedSecret,
  keyLandsOnSecret,
  outlinePage,
  probeElement,
  writtenHolding,
} from './browser-page-agent'
import { asEngineInput, asStepError, currentHref } from './browser-page-find'
import { asGesture, releaseSends, takeSends, type GestureTyping } from './browser-page-gate'
import {
  assertCondition,
  capturePage,
  dismissOverlay,
  readValues,
  waitForCondition,
} from './browser-page-reads'
import { checkAddress, leaveTyped, pinTargets } from './browser-page-seal'
import { closeSession, exportJar } from './browser-session-open'
import type { PageState } from './browser-page-state'

/**
 * A page state as the {@link BrowserSession} port: every operation an Effect
 * that fails with a typed {@link BrowserFailure}, and a close that also hands
 * the session's turn to the next run.
 */

const toFailure = (error: unknown): BrowserFailure => {
  const step = asStepError(error)
  return new BrowserFailure({ code: step.code, message: step.message })
}

/** One async page operation as an Effect with a typed failure. */
const op = <A>(run: () => Promise<A>, name: string): Effect.Effect<A, BrowserFailure> =>
  Effect.tryPromise({ try: run, catch: toFailure }).pipe(Effect.withSpan(`browser.${name}`))

/**
 * The agent gestures of the port: each a window of the submission gate
 * (`browser-page-gate.ts`), which attributes the sends it sees to it. Without a
 * gate a gesture is just its action.
 */
const gestures = (
  state: PageState
): Pick<BrowserSession, 'click' | 'fill' | 'select' | 'check' | 'press'> => ({
  click: (target, timeoutMs, onFound) =>
    onFound === undefined
      ? input(state, { name: 'click' }, () => clickElement(state, target, timeoutMs))
      : // Located first, then `onFound`, then the click: a miss never runs `onFound`.
        op(() => findClickPoint(state, target, timeoutMs), 'click-locate').pipe(
          Effect.tap(() => onFound),
          Effect.flatMap((point) =>
            input(state, { name: 'click' }, () => clickAt(state, point, timeoutMs))
          )
        ),
  fill: (filled) =>
    input(
      state,
      { name: 'fill', typing: filled.sensitive ? 'secret' : 'plain', hosts: filled.hosts },
      () => fillField(state, filled)
    ),
  select: (target, option, timeoutMs) =>
    input(state, { name: 'select', typing: 'plain' }, () =>
      selectOption(state, target, option, timeoutMs)
    ),
  check: (target, checked, timeoutMs) =>
    input(state, { name: 'check' }, () => checkBox(state, target, checked, timeoutMs)),
  press: (key, target, timeoutMs) =>
    input(state, { name: 'press' }, () => pressKey(state, key, target, timeoutMs)),
})

/**
 * One input of the engine, from a step or the agent: a gesture of the
 * submission gate, and the input a navigation it requests is attributed to.
 */
const input = (
  state: PageState,
  gesture: {
    readonly name: string
    readonly typing?: GestureTyping
    /** The hosts the credential typed belongs to. */
    readonly hosts?: readonly string[]
  },
  act: () => Promise<void>
): Effect.Effect<void, BrowserFailure> =>
  op(
    () => asEngineInput(state, () => asGesture(state, gesture.typing, act, gesture.hosts)),
    gesture.name
  )

/** What the port does for the seal of a document a secret is typed into (`browser-page-seal.ts`). */
const sealOps = (
  state: PageState
): Pick<BrowserSession, 'pinTargets' | 'checkAddress' | 'keyLandsOnSecret' | 'leaveTyped'> => ({
  pinTargets: (targets, timeoutMs) => op(() => pinTargets(state, targets, timeoutMs), 'pin'),
  checkAddress: (url) => op(() => checkAddress(state, url), 'check-address'),
  keyLandsOnSecret: (target, timeoutMs) =>
    op(() => keyLandsOnSecret(state, target, timeoutMs), 'key-on-secret'),
  leaveTyped: (awaitLeave, timeoutMs) =>
    op(() => leaveTyped(state, awaitLeave, timeoutMs), 'leave-typed'),
})

/** Where the page is: as it says, and as the browser establishes it (`browser-page-address.ts`). */
const addressOps = (state: PageState): Pick<BrowserSession, 'currentUrl' | 'endAddress'> => ({
  currentUrl: op(() => currentHref(state), 'current-url'),
  endAddress: (timeoutMs) =>
    op(
      () => (state.send === undefined ? establishedAddress(state, timeoutMs) : currentHref(state)),
      'address-after-step'
    ),
})

/**
 * The port over `state`. `release` gives the permit back; it runs once, after
 * the view is closed.
 */
export const sessionOf = (state: PageState, release: Effect.Effect<void>): BrowserSession => {
  const closed = { done: false }
  return {
    guard: state.send === undefined ? 'navigation-only' : 'full',
    goto: (url, timeoutMs) => op(() => gotoPage(state, url, timeoutMs), 'goto'),
    ...gestures(state),
    upload: (target, files, timeoutMs) =>
      op(() => uploadFiles(state, target, files, timeoutMs), 'upload'),
    waitFor: (condition, timeoutMs) =>
      op(() => waitForCondition(state, condition, timeoutMs), 'wait-for'),
    assert: (condition, timeoutMs) =>
      op(() => assertCondition(state, condition, timeoutMs), 'assert'),
    read: (request, timeoutMs) => op(() => readValues(state, request, timeoutMs), 'read'),
    dismiss: (target, timeoutMs) => op(() => dismissOverlay(state, target, timeoutMs), 'dismiss'),
    screenshot: (fullPage) => op(() => capturePage(state, fullPage), 'screenshot'),
    outline: (maxChars) => op(() => outlinePage(state, maxChars), 'outline'),
    hideSecrets: (text) => Effect.sync(() => hideTypedSecrets(state, text)),
    holdsSecret: (text) => op(() => holdsTypedSecret(state, text), 'holds-secret'),
    ...sealOps(state),
    rememberWritten: (step, written) =>
      Effect.sync(() => {
        state.written = [...state.written, { step, written }]
      }),
    writtenHolding: (secret) => Effect.sync(() => writtenHolding(state, secret)),
    probe: (target, timeoutMs) => op(() => probeElement(state, target, timeoutMs), 'probe'),
    takeSends: Effect.sync(() => takeSends(state)),
    releaseSends: (timeoutMs) => op(() => releaseSends(state, timeoutMs), 'release-sends'),
    ...addressOps(state),
    takeDialogs: Effect.sync(() => {
      const taken = state.dialogs
      state.dialogs = []
      return taken
    }),
    takeRequested: Effect.sync(() => {
      const taken = state.requested
      state.requested = []
      return [...new Set(taken)]
    }),
    exportCookies: op(() => exportJar(state), 'export-cookies'),
    close: Effect.gen(function* () {
      if (closed.done) return
      closed.done = true
      // effect-promise: total -- `closeSession` catches every failure of the jar clear and of `view.close()`; it always resolves.
      yield* Effect.promise(() => closeSession(state))
      yield* release
    }),
  }
}

/** A failure raised before any session exists. */
export const openFailure = (error: unknown): BrowserFailure =>
  error instanceof StepError
    ? new BrowserFailure({ code: error.code, message: error.message })
    : toFailure(error)
