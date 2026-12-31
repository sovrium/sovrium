/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { followAddress } from './follow-address'

/**
 * Where a page goes once the record it shows is deleted: never
 * a page saying the record is not found, and never a document load. In
 * order, the page the reader came from when it is a page of this app other
 * than the record's own; else the parent path (the path without its last
 * segment) when it is a page; else the home page. The « Deleted. » notice,
 * with its Undo, stays on screen across the move.
 */

/** Whether the page shows the record `id` of `table`, as its main region says (`page-main.tsx`). */
export function showsRecord(table: string, id: string | undefined): boolean {
  const main = typeof document === 'undefined' ? null : document.getElementById('main-content')
  return (
    id !== undefined &&
    // The record's own table comes first, before those its values are computed from.
    main?.getAttribute('data-reads')?.toLowerCase().split(',')[0] === table.toLowerCase() &&
    main.getAttribute('data-record') === id
  )
}

/** Whether `path` answers as a page. */
const isPage = async (path: string): Promise<boolean> =>
  (await fetch(path, { method: 'HEAD', credentials: 'include' }).catch(() => undefined))?.ok ===
  true

/** Move away from the page whose record was just deleted. */
export async function leaveDeletedRecord(): Promise<void> {
  // The delete's own move keeps its notice; any later move closes it. The
  // marks are spelled as `undo-notice.ts` spells them: importing it here would
  // load the toast renderer with every form.
  document.querySelector('[data-toast-undo]')?.setAttribute('data-toast-carried', '')
  const here = window.location.pathname
  const from = (window.history.state as { readonly from?: unknown } | null)?.from
  if (typeof from === 'string' && from.split('?')[0] !== here) {
    window.history.back()
    return
  }
  const parent = here.replace(/\/[^/]+\/?$/, '')
  followAddress(parent !== '' && (await isPage(parent)) ? parent : '/')
}
