/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An `automation` action pressed from an island — a menu item or an alert
 * dialog's confirm — told to the reader the way a button on the page tells it.
 *
 * The press posts to the page-press road (`/api/automations/:name/form-action`,
 * through `sendPress`, which hands the run's write receipt to the page) and reads
 * the run's outcome from the body when the action awaits it:
 *
 *  - `onSuccess` unless the run failed: its toast, then `close`, then `navigate`
 *    (`action-outcome.ts`);
 *  - `onError` when the run failed, and when the press was refused or never
 *    answered, in either mode;
 *  - an awaited press answered `202` (its run outlasts the request) has neither
 *    succeeded nor failed: only the words the server stamped for it are shown.
 */

import { runErrorOutcome, runSuccessOutcome, toastShownAhead } from './action-outcome'
import { sendPress } from './automation-press-headers'
import { renderToast } from './toast'

/** The toast an `onSuccess` / `onError` slot declares, and where a success leads. */
export interface AutomationOutcomeSlot {
  readonly navigate?: string
  readonly close?: boolean
  readonly toast?: { readonly message?: string; readonly variant?: string }
}

/** The part of an `automation` action a press reads. */
export interface AutomationPressAction {
  readonly name?: string
  readonly inputData?: Readonly<Record<string, unknown>>
  readonly await?: boolean
  readonly onSuccess?: AutomationOutcomeSlot
  readonly onError?: AutomationOutcomeSlot
  /** The words for an awaited run answered `202`, resolved on the server in the page language. */
  readonly startedMessage?: string
}

/** What a press came to: a success, a failure, or a run still going past the request. */
export type PressOutcome = 'success' | 'error' | 'started'

/** What the surface that made the press adds to it. */
export interface PressSurface {
  /** Where the control sits: the overlay holding it is the one `onSuccess.close` closes. */
  readonly origin?: Element | undefined
  /** The control pressed: a failure gives the focus back to it. */
  readonly control?: HTMLElement
  /** Show the success toast as a fire-and-forget press starts, rather than once it is accepted. */
  readonly toastAhead?: boolean
  /** The surface's own effect of a press that went through or started (a dialog closing). */
  readonly settled?: () => void
}

/** Raise the toast an `onSuccess` / `onError` slot declares. */
function showSlotToast(slot: AutomationOutcomeSlot | undefined): void {
  const toast = slot?.toast
  if (toast?.message) renderToast(toast.message, toast.variant)
}

/**
 * Post the press and read what it came to. A refused or unreachable press is
 * an error; an awaited run that failed is one too.
 */
export async function startAutomation(
  name: string,
  inputData: AutomationPressAction['inputData'],
  awaited: boolean
): Promise<PressOutcome> {
  try {
    const response = await sendPress(name, JSON.stringify({ inputData }))
    if (awaited && response.status === 202) return 'started'
    const body = (await response.json().catch(() => undefined)) as
      { readonly status?: unknown } | undefined
    return response.ok && !(awaited && body?.status === 'failed') ? 'success' : 'error'
  } catch {
    return 'error'
  }
}

/** Tell the reader what a press came to, once it is answered. */
function tellOutcome(
  action: AutomationPressAction,
  surface: PressSurface,
  outcome: PressOutcome,
  ahead: boolean
): void {
  if (outcome === 'error') {
    return runErrorOutcome(surface.control ?? null, () => showSlotToast(action.onError))
  }
  if (outcome === 'started') {
    if (action.startedMessage) renderToast(action.startedMessage)
    return surface.settled?.()
  }
  runSuccessOutcome(surface.origin, {
    toast: ahead ? undefined : () => showSlotToast(action.onSuccess),
    shownToast: ahead ? toastShownAhead(false, action.onSuccess) : undefined,
    effects: surface.settled,
    close: action.onSuccess?.close,
    navigate: action.onSuccess?.navigate,
  })
}

/** Press the automation `action` names, telling the reader what the press did. */
export async function pressAutomationAction(
  action: AutomationPressAction,
  surface: PressSurface = {}
): Promise<PressOutcome | undefined> {
  if (action.name === undefined) return undefined
  const awaited = action.await === true
  const ahead = surface.toastAhead === true && !awaited
  if (ahead) showSlotToast(action.onSuccess)
  const outcome = await startAutomation(action.name, action.inputData, awaited)
  tellOutcome(action, surface, outcome, ahead)
  return outcome
}
