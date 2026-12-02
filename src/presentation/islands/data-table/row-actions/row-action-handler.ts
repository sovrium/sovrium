/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { executeFetchAction } from '../../runtime/action-executor'
import { runSuccessOutcome } from '../../runtime/action-outcome'
import { answerOf } from '../../runtime/apply-write-words'
import { dispatch as dispatchIslandEvent } from '../../runtime/event-bus'
import { substituteRecord } from '../../runtime/fetch-action-substitution'
import { followRecordAddress } from '../../runtime/request-address'
import { renderToast } from '../../runtime/toast'
import { consoleRequestNote } from '../../runtime/toast-request-id'
import { runAccountRowAction, type AccountRowAction } from './account-row-actions'
import { runAutomationRowAction, type AutomationRowAction } from './automation-row-action'
import { runClipboardRowAction } from './clipboard-row-action'
import { rowPressReference } from './row-action-control'
import type { RowActionHandler } from './row-action-types'
import type { FetchAction } from '@/domain/models/app/pages/components/action'
import type {
  ClipboardAction,
  NavigateAction,
} from '@/domain/models/app/pages/components/action-client'

interface CreateRowActionHandlerParams {
  /**
   * The grid's table, `''` for a system-backed source. An `openSheet` action
   * names it so the drawer binds the row only to that table's update forms.
   */
  readonly tableName?: string
  /** The page-language strings, for a refusal's toast. */
  readonly strings?: Readonly<Record<string, string>> | undefined
}

type CrudAction = {
  readonly type: 'crud'
  readonly table: string
  readonly operation: 'delete' | 'update' | string
  readonly data?: unknown
  readonly onSuccess?: {
    readonly toast?: { readonly message?: string; readonly variant?: string }
    readonly close?: boolean
    readonly navigate?: string
  }
  readonly onError?: { readonly toast?: { readonly message?: string; readonly variant?: string } }
}

/**
 * What one press re-reads and where it came from: the grid's table, and the
 * pressed button — the overlay holding the table is the one `close` closes,
 * asked BEFORE the re-read replaces the button.
 */
interface RowPress {
  readonly tableName: string | undefined
  readonly origin: Element | undefined
  readonly strings?: Readonly<Record<string, string>> | undefined
}

/**
 * Issue the HTTP request for the configured CRUD operation.
 *
 * Returns `undefined` when the operation is not one of the supported verbs
 * (the calling code treats that as an error/no-toast scenario).
 */
async function performCrudRequest(
  crudAction: CrudAction,
  recordId: string,
  headers: Readonly<Record<string, string>>
): Promise<Response | undefined> {
  const url = `/api/tables/${crudAction.table}/records/${encodeURIComponent(recordId)}`
  if (crudAction.operation === 'delete') {
    return fetch(url, { method: 'DELETE', headers })
  }
  if (crudAction.operation === 'update') {
    return fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(crudAction.data ?? {}),
    })
  }
  return undefined
}

/**
 * Render the toast configured under the matching `onSuccess`/`onError` slot.
 */
function renderCrudToast(crudAction: CrudAction, outcome: 'success' | 'error'): void {
  const slot = outcome === 'success' ? crudAction.onSuccess : crudAction.onError
  const message = slot?.toast?.message
  if (message) {
    renderToast(message, slot?.toast?.variant)
  }
}

/**
 * A press the server accepted, whose answer names no receipt: the page's write
 * entry point refreshes what it concerns, the grid's own table (its lists and
 * the figures over it), or, for a grid over a system source, every element
 * whose reads only its answer can name, the grid among them.
 */
async function refreshAfterPress(tableName: string | undefined): Promise<void> {
  // The write runtime loads on the first write, never at mount.
  const { applyWrite } = await import('../../runtime/apply-write-refresh')
  await applyWrite({ receipt: { tables: tableName ? [{ table: tableName }] : [] } })
}

/**
 * A self-reporting row action answered: an accepted account method re-reads the
 * grid. An automation's answer named what its run wrote, which is refreshed already.
 */
async function settleSelfReported(
  reported: Promise<boolean>,
  type: string,
  tableName: string | undefined
): Promise<void> {
  if ((await reported) && type !== 'automation') await refreshAfterPress(tableName)
}

/**
 * Dispatch a config `type: 'fetch'` operate action (Consoles-as-Config CAP-3)
 * through the shared action-executor, then refresh the table when the response
 * is a success under the action's `responseEnvelope`.
 *
 * The clicked `record` is threaded through so a `navigate` / `download` action
 * target resolves its `$record.<field>` references against the row (e.g. a
 * per-file download over `…/files/$record.key`).
 */
async function runFetchRowAction(
  fetchAction: FetchAction,
  record: Record<string, unknown>,
  press: RowPress
): Promise<void> {
  const { origin } = press
  const result = await executeFetchAction(fetchAction, {
    renderToast,
    record,
    failureNote: consoleRequestNote(press.strings),
    ...(origin === undefined ? {} : { origin }),
  })
  if (result?.ok) await refreshAfterPress(press.tableName)
}

/**
 * Issue the configured CRUD operation against the records API through the
 * page's write (`runtime/apply-write.ts`), which changes every list at once,
 * refreshes what the write concerns and says why a refusal was refused (the
 * author's `onError` toast in its place, when there is one). An accepted
 * write then follows `onSuccess.navigate`, its `$record.<field>` filled from the
 * row pressed — as an automation or `fetch` row action does.
 */
async function runCrudRowAction(
  crudAction: CrudAction,
  record: Record<string, unknown>,
  press: RowPress
): Promise<void> {
  const recordId = String(record['id'] ?? '')
  const kind = crudAction.operation
  if (!recordId || (kind !== 'delete' && kind !== 'update')) return
  // The write entry point loads on the first write, never at mount.
  const { authorWords, beginWrite } = await import('../../runtime/apply-write')
  // The page's write: a deleted row leaves every list at once and comes back
  // if the server refuses; what it changed is refreshed on the answer.
  const write = beginWrite({
    table: crudAction.table,
    kind,
    ids: [recordId],
    // An author's own toast replaces the engine's words.
    ...authorWords(crudAction),
    strings: press.strings,
  })
  const response = await performCrudRequest(crudAction, recordId, write.headers).catch(
    () => undefined
  )
  const saved = await write.settle(await answerOf(response))
  if (saved) runCrudSuccess(crudAction, record, press)
  // Too many writes was already said, with how long to wait.
  else if (response?.status !== 429) renderCrudToast(crudAction, 'error')
}

/** An accepted crud row action: its toast, and where it moves on. */
function runCrudSuccess(crudAction: CrudAction, record: Record<string, unknown>, press: RowPress) {
  const navigate = crudAction.onSuccess?.navigate
  runSuccessOutcome(press.origin, {
    toast: () => renderCrudToast(crudAction, 'success'),
    close: crudAction.onSuccess?.close,
    navigate: navigate === undefined ? undefined : substituteRecord(navigate, record),
  })
}

/**
 * The row actions that issue their own request and report whether it was
 * accepted: an item-level account method (`auth` with a `target`), an
 * automation press, whose `inputData` is filled from the clicked row, and a
 * clipboard copy of the row's value, which never asks for a re-read, and a
 * navigate, which leaves for its path and has nothing to re-read either.
 * `undefined` for any other action.
 */
function runSelfReportingRowAction(
  action: { readonly type: string; readonly press?: unknown },
  record: Record<string, unknown>,
  origin: Element | undefined
): Promise<boolean> | undefined {
  // `action` may carry `press`, the record reference the server judges it on.
  if (action.type === 'auth') {
    return runAccountRowAction(action as AccountRowAction, record, renderToast)
  }
  if (action.type === 'automation') {
    return runAutomationRowAction(action as AutomationRowAction, record, renderToast, origin)
  }
  // A copy writes nothing the grid holds, so it never re-reads it.
  if (action.type === 'clipboard') {
    return runClipboardRowAction(action as ClipboardAction, record, origin).then(() => false)
  }
  // A navigate follows its path, `$record.<field>` filled from the row, exactly
  // as a row click does: a path that leads nowhere is not followed.
  if (action.type === 'navigate') {
    const { path, openInNewTab } = action as NavigateAction
    void followRecordAddress(path, record, openInNewTab)
    return Promise.resolve(false)
  }
  return undefined
}

/**
 * Create a row-action handler closed over the grid's table.
 *
 * Performs the action, then renders the configured success/error toast. An
 * accepted write ends in the page's write entry point, which refreshes every
 * element it concerns without a full page navigation.
 */
export function createRowActionHandler({
  tableName,
  strings,
}: CreateRowActionHandlerParams): RowActionHandler {
  return async (action, record, origin) => {
    const press: RowPress = { tableName, origin, strings }
    // OpenDrawer action (discriminated by `action: 'openSheet'`, not `type`):
    // fire the shared `sovrium:open-drawer` event so a sibling drawer / detail
    // island opens populated by the clicked row. Used by the automation-runs
    // directory's action column to open the run-detail pane over `…/runs/:runId`.
    const rawAction = action.action as { readonly action?: string; readonly component?: string }
    if (rawAction.action === 'openSheet' && typeof rawAction.component === 'string') {
      dispatchIslandEvent('sovrium:open-drawer', {
        id: rawAction.component,
        record: record as Record<string, unknown>,
        ...(tableName ? { table: tableName } : {}),
      })
      return
    }
    // Narrow off variants without a `type` discriminator (e.g. OpenDrawerAction
    // uses `action: openSheet` instead).
    if (!('type' in action.action)) return

    // Config `type: 'fetch'` operate action (Consoles-as-Config CAP-3).
    if (action.action.type === 'fetch') {
      await runFetchRowAction(
        action.action as FetchAction,
        record as Record<string, unknown>,
        press
      )
      return
    }

    // An item-level account method or an automation press: one request, then
    // the grid shows what the server now holds.
    // A conditioned row action names its row, so the server judges the press on it.
    const reference = rowPressReference(action, record, tableName)
    const reported = runSelfReportingRowAction(
      reference === undefined ? action.action : { ...action.action, press: reference },
      record as Record<string, unknown>,
      origin
    )
    if (reported) return settleSelfReported(reported, action.action.type, tableName)

    // Only the `crud` variant is otherwise honored by row-actions.
    if (action.action.type !== 'crud') return
    await runCrudRowAction(action.action as CrudAction, record as Record<string, unknown>, press)
  }
}
