/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the status line beside the sheet tabs says: nothing, `Saving…` while a
 * change is queued or in flight, `Saved.` once the queue empties on a stored
 * change. `Saved.` stays until the next change: no timer clears it. When the
 * last queued change is refused or fails, the line empties and the alert says
 * why. Once a clean-up is saved, the line says what it did instead of `Saved.`
 */

import type { SheetWords } from './sheet-words'

/** What happened to the queue of changes. */
export type SaveEvent = 'queued' | 'stored' | 'refused' | 'failed'

/** What the status line says. */
export type SaveStatus = 'none' | 'saving' | 'saved'

/** The status after `event`, with `pendingAfter` changes still queued. */
export const saveStatusAfter = (event: SaveEvent, pendingAfter: number): SaveStatus => {
  if (event === 'queued' || pendingAfter > 0) return 'saving'
  return event === 'stored' ? 'saved' : 'none'
}

/** The status line's word for each save status; nothing for none. */
const STATUS_WORD = {
  none: undefined,
  saving: 'spreadsheet.saving',
  saved: 'spreadsheet.saved',
} as const

/** What the status line says: what the last change did once saved (`saying`), else the status's word. */
export const statusLineOf = (
  status: SaveStatus,
  saying: string | undefined,
  words: SheetWords
): string => {
  if (status === 'saved' && saying !== undefined) return saying
  const word = STATUS_WORD[status]
  return word === undefined ? '' : words(word)
}
