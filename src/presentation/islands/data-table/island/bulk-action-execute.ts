/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answerOf } from '../../runtime/apply-write-words'
import { renderToast } from '../../runtime/toast'
import type { DataTableInstance } from './table-features'
import type { DataTableBulkAction } from '@/domain/models/app/pages/components/component-types/data/table/schema'

type BulkCrudAction = {
  readonly type: 'crud'
  readonly table: string
  readonly operation: 'delete' | 'update' | string
  readonly data?: unknown
  readonly onSuccess?: { readonly toast?: { readonly message?: string; readonly variant?: string } }
  readonly onError?: { readonly toast?: { readonly message?: string; readonly variant?: string } }
}

/**
 * Build the endpoint URL for the given bulk-CRUD operation, or `undefined` if
 * the operation is not supported by the bulk endpoints.
 */
function buildBulkEndpoint(
  tableName: string,
  operation: 'delete' | 'update' | string
): string | undefined {
  if (operation === 'delete') return `/api/tables/${tableName}/records/bulk-delete`
  if (operation === 'update') return `/api/tables/${tableName}/records/bulk-update`
  return undefined
}

/**
 * Encode the request body the bulk endpoints expect.
 *
 * The endpoints read their inputs through Hono's `c.req.parseBody()`, so the
 * body stays form-encoded (`_ids`, `_data`) even though it now travels over
 * `fetch` rather than a submitted `<form>` — the wire contract is unchanged,
 * only the transport.
 *
 * `_redirect` is deliberately NOT sent. It existed solely to give the native
 * form submission somewhere to land, and the endpoints answer a 302 whenever it
 * is present; `fetch` follows redirects transparently, so including it would
 * resolve to the redirected page's HTML with `ok: true` and report success
 * without ever reading the operation's own result. The endpoints already treat
 * an absent `_redirect` as "reply with JSON", which is the branch this takes.
 */
function encodeBulkBody(crudAction: BulkCrudAction, ids: readonly string[]): URLSearchParams {
  const carriesData = crudAction.operation === 'update' && Boolean(crudAction.data)
  return new URLSearchParams({
    _ids: JSON.stringify(ids),
    ...(carriesData ? { _data: JSON.stringify(crudAction.data) } : {}),
  })
}

/** A bulk change's values, as a record of fields. */
const isValues = (data: unknown): data is Readonly<Record<string, unknown>> =>
  typeof data === 'object' && data !== null && !Array.isArray(data)

/**
 * Render the toast configured under the matching `onSuccess`/`onError` slot.
 */
function renderBulkToast(crudAction: BulkCrudAction, outcome: 'success' | 'error'): void {
  const slot = outcome === 'success' ? crudAction.onSuccess : crudAction.onError
  const message = slot?.toast?.message
  if (message) {
    renderToast(message, slot?.toast?.variant)
  }
}

/**
 * Execute a bulk action against the records API and report its outcome in
 * place: the configured success/error toast is rendered (a refusal because the
 * writes were too many says so instead, with the seconds to wait), and the table query is
 * invalidated on success so the rows refresh without a page reload.
 *
 * The endpoints are authorized per field and per value, so a bulk update can
 * legitimately be refused (a field the caller may not write, an engine-managed
 * readonly column, a value its column rejects). Every such refusal arrives as a
 * normal response with `ok: false`, which is why the outcome is decided from the
 * response rather than from whether the request threw. Resolves `true` when the
 * write went through.
 */
export async function executeBulkAction(
  table: DataTableInstance,
  action: DataTableBulkAction,
  /** The page-language strings, for a refusal's toast. */
  strings?: Readonly<Record<string, string>>
): Promise<boolean> {
  // OpenDrawerAction uses `action: openSheet` instead of `type`; only the
  // `crud` variant supports the bulk-records workflow, so any non-typed or
  // non-crud action is a no-op.
  if (!('type' in action.action) || action.action.type !== 'crud') return false

  const crudAction = action.action as BulkCrudAction
  const endpoint = buildBulkEndpoint(crudAction.table, crudAction.operation)
  if (!endpoint) return false

  const ids = table
    .getFilteredSelectedRowModel()
    .rows.map((row) => String(row.original['id'] ?? ''))

  const { authorWords, beginWrite } = await import('../../runtime/apply-write')
  // The page's write (`runtime/apply-write.ts`): deleted rows leave every list
  // at once and come back if the server refuses; a delete says so once, with one
  // Undo for them all, unless the author's own toast speaks instead.
  const write = beginWrite({
    table: crudAction.table,
    kind: crudAction.operation === 'delete' ? 'delete' : 'update',
    ids,
    // A change of known values moves every selected record at once (a card to its new column).
    ...(isValues(crudAction.data) && { values: crudAction.data }),
    ...authorWords(crudAction),
    strings,
  })
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: write.headers,
    body: encodeBulkBody(crudAction, ids),
  }).catch(() => undefined)
  const saved = await write.settle(await answerOf(response))
  if (saved || response?.status !== 429) renderBulkToast(crudAction, saved ? 'success' : 'error')
  return saved
}
