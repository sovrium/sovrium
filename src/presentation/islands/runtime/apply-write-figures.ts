/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { derivedReads, pageReads, type DerivedRead, type ReadAddress } from './page-write-state'
import type { Receipt } from './apply-write-words'

/**
 * The figures of the page read outside the query cache (`page-write-state.ts`),
 * read again once a write is answered (`apply-write-refresh.ts`): every figure
 * over a table the receipt names, and every figure following the comment
 * thread a comment write names. A figure that batches is read in the page's
 * batched read, loaded for it when no other element of the page loaded it.
 */

/** A comment thread a write changed: the record its comments belong to. */
export interface WrittenThread {
  readonly table: string
  readonly recordId: string
}

/** Whether two table names are the same table (names are compared without case). */
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The entries of a receipt among `reads`; every one when `reads` is unknown or the receipt incomplete. */
export const writtenAmong = (reads: readonly string[] | undefined, receipt: Receipt) =>
  reads === undefined || receipt.incomplete === true
    ? undefined
    : receipt.tables.filter((entry) => reads.some((table) => same(table, entry.table)))

/** Whether `figure` follows the comment thread `thread`. */
const followsThread = (figure: DerivedRead, thread: WrittenThread | undefined): boolean =>
  thread !== undefined &&
  figure.thread !== undefined &&
  same(figure.thread.table, thread.table) &&
  figure.thread.recordId === thread.recordId

/** A figure's read on a page whose figures do not batch: its credentialed GET. */
const readAlone: ReadAddress = (address) => fetch(address, { credentials: 'include' })

/** Read `figures` again through `read`, an address two of them read asked once. */
const readEach = (figures: readonly DerivedRead[], read: ReadAddress): Promise<void>[] => {
  const once = new Map<string, Promise<Response>>()
  const shared = (address: string): Promise<Response> => {
    const answer = once.get(address) ?? read(address)
    once.set(address, answer)
    return answer.then((response) => response.clone())
  }
  return figures.map((figure) => figure.refresh(shared))
}

/**
 * Read again every figure registered outside the query cache that `write`
 * concerns, in the same pass as the cached ones, so their reads join the same
 * batch; an address two figures read is read once. A figure that batches on a
 * page that has not loaded the batched read loads it first.
 */
export function refreshDerivedReads(
  write: { readonly receipt: Receipt; readonly thread?: WrittenThread | undefined },
  read: ReadAddress | undefined = pageReads.batched
): Promise<void>[] {
  const figures = [...derivedReads].filter(
    (figure) =>
      followsThread(figure, write.thread) || writtenAmong(figure.reads, write.receipt)?.length !== 0
  )
  if (read !== undefined || !figures.some((figure) => figure.batches === true)) {
    return readEach(figures, read ?? readAlone)
  }
  return [
    import('./batched-read')
      .then(() => Promise.all(readEach(figures, pageReads.batched ?? readAlone)))
      .then(() => undefined),
  ]
}
