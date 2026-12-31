/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answerOf } from '../runtime/apply-write-words'

/**
 * Write a card's move back, through the page's write (`runtime/apply-write.ts`):
 * every other list holding the record shows the move at once, and a refused
 * move is put back everywhere, the board included, with the reason said in an
 * alert (a table rule's own sentence when it sent one). After a refusal the
 * lists holding the record read it again, so the card lands where the record
 * is now, even if someone moved it meanwhile. Resolves whether it was saved.
 */
export async function persistKanbanDrop(
  tableName: string,
  recordId: string,
  updates: Readonly<Record<string, string>>
): Promise<boolean> {
  if (!tableName) return true
  // The write entry point loads on the first write, never at mount.
  const { beginWrite } = await import('../runtime/apply-write')
  const write = beginWrite({ table: tableName, kind: 'update', ids: [recordId], values: updates })
  const response = await fetch(`/api/tables/${tableName}/records/${encodeURIComponent(recordId)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...write.headers },
    body: JSON.stringify(updates),
  }).catch(() => undefined)
  return write.settle(await answerOf(response))
}
