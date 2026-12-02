/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Confirm-action dispatch for the alert-dialog island.
 *
 * When an alert-dialog's confirm button carries a configured automation
 * `action`, pressing it POSTs the action to the same
 * `/api/automations/:name/form-action` endpoint the always-loaded page-button
 * runtime uses — so a confirmation dialog can fire a gated automation rather
 * than merely closing — and tells the reader what the run did as a button
 * does (`automation-action-press.ts`). An awaited run keeps the dialog open,
 * its confirm button pending, until the run ends. Extracted from
 * `dialog-island.tsx` to keep that island under its line cap.
 */

import { useCallback, useRef, useState } from 'react'
import {
  pressAutomationAction,
  type AutomationOutcomeSlot,
} from '../runtime/automation-action-press'
import { followAddress } from '../runtime/follow-address'
import { toastWriteRefusal } from '../runtime/write-refusal'

/**
 * Automation action the alert-dialog's confirm button dispatches. Mirrors the
 * page-button `AutomationAction` shape. Two kinds are wired: an `automation`
 * (a confirm gating a destructive automation) and a `crud` delete of the record
 * the page is bound to. Other actions are ignored — the confirm just closes the
 * dialog.
 */
export interface DialogConfirmAction {
  readonly type?: string
  readonly name?: string
  readonly inputData?: Record<string, unknown>
  /** `crud` actions: the operation; only `delete` is dispatched from a dialog. */
  readonly operation?: string
  readonly table?: string
  /** `crud` delete: the bound record's id, stamped on the server from the page record. */
  readonly recordId?: string
  /** Where the reader goes once it went through (and, for an automation, its toast). */
  readonly onSuccess?: AutomationOutcomeSlot
  /** `automation`: what a refused or failed run shows. */
  readonly onError?: AutomationOutcomeSlot
  /** `automation`: hold the confirm button pending until the run ends. */
  readonly await?: boolean
  /** `automation`: the pending word, resolved on the server (the built-in one when not authored). */
  readonly pendingLabel?: string
  /** `automation`: the words for an awaited run still going past the request. */
  readonly startedMessage?: string
}

/**
 * Delete the record the dialog sits on. The records API applies the table's
 * own delete permission; a refusal answers 404 and the record simply stays. A
 * refusal because the writes were too many is told, with the seconds to wait.
 * A delete that went through moves the reader to the action's
 * `onSuccess.navigate`, so they are never left on the page of a record that no
 * longer exists.
 */
function deleteBoundRecord(
  table: string,
  recordId: string,
  onSuccess: DialogConfirmAction['onSuccess']
): void {
  const destination = onSuccess?.navigate
  void fetch(`/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  })
    .then((response) => {
      if (toastWriteRefusal(response)) return
      if (response.ok && destination !== undefined) followAddress(destination)
    })
    .catch(() => undefined)
}

/**
 * Dispatch the confirm button's action as the dialog closes: a `crud` delete of
 * the bound record, or an automation press whose outcome is told once its
 * start is answered. Any other action (or a missing name) is a no-op — the
 * dialog still closes.
 */
function dispatchConfirmAction(action: DialogConfirmAction | undefined): void {
  if (action?.type === 'crud' && action.operation === 'delete' && action.table && action.recordId) {
    deleteBoundRecord(action.table, action.recordId, action.onSuccess)
    return
  }
  if (action?.type !== 'automation' || !action.name) return
  void pressAutomationAction({ ...action, inputData: action.inputData ?? {} })
}

/** The confirm button's press, as the dialog's footer draws it. */
export interface ConfirmPress {
  /** Run the action; `control` is the confirm button. */
  readonly press: (control: HTMLElement) => void
  /** True for an awaited automation: confirming does not close the dialog by itself. */
  readonly holdsOpen: boolean
  /** True while the awaited run is going. */
  readonly pending: boolean
  /** The word the pending button reads. */
  readonly pendingWord: string
}

/**
 * The confirm button's press. Without `await`, the button closes the dialog and
 * the action runs behind it. With an awaited automation, the dialog stays: the
 * button is pending until the run ends, then a success (or a run still going)
 * closes the dialog before `onSuccess` moves on, and a failure gives the button
 * back with the dialog still open.
 */
export function useConfirmPress(
  action: DialogConfirmAction | undefined,
  setOpen: (open: boolean) => void
): ConfirmPress {
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const holdsOpen = action?.type === 'automation' && action.await === true && !!action.name
  const press = useCallback(
    (control: HTMLElement): void => {
      if (!holdsOpen || action === undefined) return dispatchConfirmAction(action)
      if (inFlight.current) return
      inFlight.current = true
      setPending(true)
      const settle = (): void => {
        inFlight.current = false
        setPending(false)
      }
      void pressAutomationAction(
        { ...action, inputData: action.inputData ?? {} },
        { control, settled: () => setOpen(false) }
      ).finally(settle)
    },
    [action, holdsOpen, setOpen]
  )
  return { press, holdsOpen, pending, pendingWord: action?.pendingLabel ?? 'Running…' }
}
