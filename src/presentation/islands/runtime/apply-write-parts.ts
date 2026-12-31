/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answerOf, parseReceipt, type WriteAnswer, type WrittenTable } from './apply-write-words'

/**
 * A write sent in parts (an import in chunks, an undo of a long paste): each
 * part carries the write's id, and the parts' answers are settled as one.
 * Loaded with the write runtime (`apply-write.ts`), never at mount.
 */

/** Send one part of a write: a JSON `POST` (or `PATCH`) to `address`, named by the write's headers. */
export async function sendPart(
  address: string,
  body: unknown,
  write: { readonly headers: Readonly<Record<string, string>> },
  method: 'POST' | 'PATCH' = 'POST'
): Promise<WriteAnswer> {
  const response = await fetch(address, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...write.headers },
    body: JSON.stringify(body),
  }).catch(() => undefined)
  return answerOf(response)
}

/** Two receipts' tables as one list, each table once: its ids joined, or none when either named none. */
const joinedTables = (tables: readonly WrittenTable[]): readonly WrittenTable[] =>
  tables.reduce<readonly WrittenTable[]>((joined, entry) => {
    const held = joined.find(({ table }) => table === entry.table)
    if (held === undefined) return [...joined, entry]
    const ids =
      held.ids === undefined || entry.ids === undefined ? undefined : [...held.ids, ...entry.ids]
    const gone = [...(held.gone ?? []), ...(entry.gone ?? [])]
    const merged: WrittenTable = {
      table: held.table,
      ...(ids !== undefined && { ids }),
      ...(gone.length > 0 && { gone }),
    }
    return joined.map((row) => (row === held ? merged : row))
  }, [])

/** Whether the server saved what was sent. */
export const isSaved = ({ status }: WriteAnswer): boolean =>
  status !== undefined && status >= 200 && status < 300

/** The refusal a write sent in parts says: the first the server gave, else the first unanswered part. */
const firstRefusal = (refused: readonly WriteAnswer[]): WriteAnswer =>
  refused.find(({ status }) => status !== undefined) ?? refused[0] ?? { status: undefined }

/**
 * One write sent in parts (an import in chunks, an undo of a long paste).
 *
 * `partly` says what a write some of whose parts were refused is:
 * - `'saved'` (the default), for a write that changed nothing on the page in
 *   advance and says its refused parts itself (an import lists its failed
 *   rows): saved, its receipt every table the saved parts named;
 * - `'refused'`, for a write the page already showed whole (the records of an
 *   undo already left every list): the first refusal, so the page puts them
 *   all back, says it once, and reads the table again, which drops the records
 *   the saved parts did change.
 *
 * Every part refused: the first refusal, or no answer when none was sent.
 */
export function combinedAnswer(
  answers: readonly WriteAnswer[],
  partly: 'saved' | 'refused' = 'saved'
): WriteAnswer {
  const saved = answers.filter(isSaved)
  const refused = answers.filter((answer) => !isSaved(answer))
  if (saved.length === 0 || (partly === 'refused' && refused.length > 0)) {
    return firstRefusal(refused)
  }
  const receipts = saved.map(({ receipt }) => parseReceipt(receipt))
  // A saved part that named nothing it changed: the page reads the written table again.
  if (receipts.some((receipt) => receipt === undefined)) return { status: 200 }
  const tables = joinedTables(receipts.flatMap((receipt) => receipt?.tables ?? []))
  const pending = receipts.some((receipt) => receipt?.pending === true)
  // A part whose receipt could not name every change it made makes the write's incomplete too.
  const incomplete = receipts.some((receipt) => receipt?.incomplete === true)
  return {
    status: 200,
    receipt: JSON.stringify({
      tables,
      ...(pending && { pending: true }),
      ...(incomplete && { incomplete: true }),
    }),
  }
}
