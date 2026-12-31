/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { runSuccessOutcome, toastShownAhead } from '../../runtime/action-outcome'
import { sendPress } from '../../runtime/automation-press-headers'
import { applyFetchSuccessEffects } from '../../runtime/fetch-action-effects'
import { substituteRecord, substituteRecordInBody } from '../../runtime/fetch-action-substitution'
import type { ActionToast } from '../../runtime/toast'

type OutcomeToast = { readonly toast?: ActionToast }

/**
 * A success slot: its toast, where it goes next (`$record.*` from the row),
 * `close`, and the same-page refreshes `refetch` and `reload`.
 */
type OutcomeSuccess = OutcomeToast & {
  readonly navigate?: string
  readonly close?: boolean
  readonly refetch?: string | readonly string[]
  readonly reload?: boolean
}

/** The `type: 'automation'` action an actions column entry may carry. */
export type AutomationRowAction = {
  readonly type: 'automation'
  readonly name: string
  readonly inputData?: Record<string, unknown>
  readonly await?: boolean
  readonly onSuccess?: OutcomeSuccess
  readonly onError?: OutcomeToast
  /** What an awaited press answered `202` says, in the page language (`action-confirm-lift.ts`). */
  readonly startedMessage?: string
  /** The row the press was made on, when the action is a conditioned control (`row-action-control.ts`). */
  readonly press?: { readonly table: string; readonly recordId: string; readonly control: string }
}

type ToastRenderer = (
  message: string,
  variant?: string,
  duration?: number,
  controls?: ActionToast
) => void

/** Where the success goes next, its `$record.*` filled from the row pressed. */
function rowNavigate(
  onSuccess: OutcomeSuccess | undefined,
  record: Record<string, unknown>
): string | undefined {
  const navigate = onSuccess?.navigate
  return navigate === undefined ? undefined : substituteRecord(navigate, record)
}

/** The press's body: the row-filled `inputData`, and the row it names when it names one. */
const pressBody = (action: AutomationRowAction, record: Record<string, unknown>): string =>
  JSON.stringify({
    inputData: substituteRecordInBody(action.inputData ?? {}, record),
    ...(action.press === undefined ? {} : { press: action.press }),
  })

/**
 * What a press's answer says: an awaited run still going (`202`), a refused
 * press or a run that `failed`, or an accepted one.
 */
async function readPressAnswer(
  response: Response,
  awaitRun: boolean
): Promise<'started' | 'failed' | 'accepted'> {
  if (awaitRun && response.status === 202) return 'started'
  const body = (await response.json().catch(() => undefined)) as
    { readonly status?: unknown } | undefined
  return !response.ok || (awaitRun && body?.status === 'failed') ? 'failed' : 'accepted'
}

/**
 * Press an automation from a row: the same request a page `button` with this
 * action sends (`POST /api/automations/<name>/form-action` with `{ inputData }`),
 * its `$record.<field>` references filled from the clicked row rather than the
 * page's record. The toast rules match the page button's: a fire-and-forget
 * press shows `onSuccess` on the press itself, an awaited one reads the run's
 * status (a `202`, its run going on, shows only `startedMessage`), and a
 * refused press or a network failure shows `onError`. An
 * accepted press then closes the overlay holding the table when `onSuccess.close`
 * asks (`origin` is the pressed button), and follows `onSuccess.navigate`,
 * filled from the same row.
 *
 * Resolves `true` when the press was accepted, so the grid can re-read the rows
 * the run may have changed.
 */
export async function runAutomationRowAction(
  action: AutomationRowAction,
  record: Record<string, unknown>,
  renderToast: ToastRenderer,
  origin?: Element
): Promise<boolean> {
  const show = (slot: OutcomeToast | undefined): void => {
    const toast = slot?.toast
    if (toast?.message) renderToast(toast.message, toast.variant, toast.duration, toast)
  }
  const awaitRun = action.await === true
  if (!awaitRun) show(action.onSuccess)
  try {
    // What its run wrote refreshes every element it concerns, the grid included.
    const response = await sendPress(action.name, pressBody(action, record), {
      reload: action.onSuccess?.reload,
    })
    const answer = await readPressAnswer(response, awaitRun)
    // An awaited run answered `202` has neither succeeded nor failed yet: only
    // the server's words for it, and nothing the success or the failure asks.
    if (answer === 'started') {
      show({ toast: { message: action.startedMessage } })
      return false
    }
    if (answer === 'failed') {
      show(action.onError)
      return false
    }
    runSuccessOutcome(origin, {
      toast: awaitRun ? () => show(action.onSuccess) : undefined,
      shownToast: toastShownAhead(awaitRun, action.onSuccess),
      effects: () => applyFetchSuccessEffects({ reload: action.onSuccess?.reload }),
      close: action.onSuccess?.close,
      navigate: rowNavigate(action.onSuccess, record),
    })
    return true
  } catch {
    show(action.onError)
    return false
  }
}
