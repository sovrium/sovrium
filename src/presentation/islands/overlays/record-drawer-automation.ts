/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record sheet's footer `automation` action: the press a page `button` with
 * the same action sends (`POST /api/automations/<name>/form-action` with
 * `{ inputData }`), its `$record.<field>` references filled from the record the
 * sheet shows. `await`, `onSuccess` and `onError` hold as on the button: a
 * fire-and-forget press says `onSuccess` once its start is accepted, an awaited
 * one reads the run's status (a `202`, its run still going, says only
 * `startedMessage`), and a refused press or a failed run says `onError`. Each
 * message may quote the run's answer (`$response.id`, `$response.status`).
 */

import { sendPress } from '../runtime/automation-press-headers'
import { substituteRecordInBody, substituteResponse } from '../runtime/fetch-action-substitution'
import type { ActionToast } from '../runtime/toast'
import type { AutomationAction } from '@/domain/models/app/pages/components/action-operations'

type OutcomeSlot = { readonly toast?: ActionToast }

/** The sheet's automation action, with the server's words for a run that goes on. */
export type DrawerAutomationAction = AutomationAction & { readonly startedMessage?: string }

type ToastRenderer = (
  message: string,
  variant?: string,
  duration?: number,
  controls?: ActionToast
) => void

/** What the sheet knows of the control pressed: its table, the record's id and the control id. */
interface DrawerPress {
  readonly table: string | undefined
  readonly recordId: unknown
  readonly control: string | undefined
}

/**
 * The press reference a record-bound control sends, so the server judges the
 * record's read gate and the action's condition and reads the input off the
 * record itself; `undefined` when the sheet holds no saved record or control.
 */
const pressReferenceOf = (press: DrawerPress | undefined) => {
  if (press === undefined || press.table === undefined || press.control === undefined) {
    return undefined
  }
  const { recordId } = press
  if (typeof recordId !== 'string' && typeof recordId !== 'number') return undefined
  return { table: press.table, recordId: String(recordId), control: press.control }
}

/** Say a slot's message, its `$response.*` read from the run's answer. */
const sayOf =
  (renderToast: ToastRenderer, body: unknown) =>
  (slot: OutcomeSlot | undefined): void => {
    const toast = slot?.toast
    if (toast?.message)
      renderToast(substituteResponse(toast.message, body), toast.variant, toast.duration, toast)
  }

/**
 * Press the automation on the sheet's record. Resolves `true` when the run was
 * accepted (and, awaited, did not fail), so the sheet reads its record again.
 */
export async function runDrawerAutomation(
  action: DrawerAutomationAction,
  record: Readonly<Record<string, unknown>>,
  renderToast: ToastRenderer,
  press?: DrawerPress
): Promise<boolean> {
  const reference = pressReferenceOf(press)
  const awaitRun = action.await === true
  try {
    const response = await sendPress(
      action.name,
      JSON.stringify({
        inputData: substituteRecordInBody(action.inputData ?? {}, { ...record }),
        ...(reference === undefined ? {} : { press: reference }),
      })
    )
    const body = (await response.json().catch(() => undefined)) as
      { readonly status?: unknown } | undefined
    const say = sayOf(renderToast, body)
    if (awaitRun && response.status === 202) {
      say({ toast: { message: action.startedMessage } })
      return false
    }
    if (!response.ok || (awaitRun && body?.status === 'failed')) {
      say(action.onError)
      return false
    }
    say(action.onSuccess)
    return true
  } catch {
    sayOf(renderToast, undefined)(action.onError)
    return false
  }
}
