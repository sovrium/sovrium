/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the import wizard sends its chunks when the route refuses one. The route
 * writes a chunk all or nothing, so a refused chunk is split in two halves and
 * each half sent again, a half refused again split the same way, down to one
 * row: every row the route accepts is written, and a row refused on its own is
 * failed with the route's reason. A chunk of n rows refused costs at most
 * 2n − 2 calls after the refused one, reached only when every row is refused.
 * A chunk whose every row, each sent alone, has no place in the table says that
 * the ones after it have none either: the import stops there.
 *
 * Any other answer (a spent write budget, a server failure, a lost connection)
 * stops the import: nothing more is sent, and every row not yet written, in
 * this chunk and in every later one, is failed with no reason, which the caller
 * words as « the server was busy ». No row is left uncounted.
 *
 * The sending is injected, so the plan is read without a server.
 */

/** What the route answered for one call. */
export type SendAnswer =
  | { readonly created: number; readonly updated: number; readonly skipped: number }
  | {
      readonly refused: string
      /** The route has no place for the rows, and does not say why. */
      readonly unplaced?: boolean
    }
  | undefined

/** The rows of a whole import, settled: counts, and each failed row with its reason. */
export interface Settled<T> {
  readonly created: number
  readonly updated: number
  readonly skipped: number
  /** `reason` is absent for a row never confirmed because the import stopped. */
  readonly failed: readonly { readonly row: T; readonly reason?: string }[]
  readonly stopped: boolean
}

/**
 * Send each chunk in turn, a refused set split in halves down to one row; once
 * an answer stops the import, every row still unsent is failed with no reason.
 * `onDone` is told of each row once, when it is written or refused for good: a
 * set sent again in halves counts by its halves.
 */
export async function settleChunks<T>(
  chunks: readonly (readonly T[])[],
  send: (rows: readonly T[]) => Promise<SendAnswer>,
  onDone: (rows: number) => void = () => {}
): Promise<Settled<T>> {
  const out = {
    created: 0,
    updated: 0,
    skipped: 0,
    failed: [] as Settled<T>['failed'],
    stopped: false,
    /** The rows sent alone that had no place, in the chunk being settled. */
    unplaced: 0,
  }
  const settle = async (rows: readonly T[]): Promise<void> => {
    const answer = out.stopped ? undefined : await send(rows)
    if (answer === undefined) {
      out.stopped = true
      out.failed = [...out.failed, ...rows.map((row) => ({ row }))]
    } else if (!('refused' in answer)) {
      out.created += answer.created
      out.updated += answer.updated
      out.skipped += answer.skipped
      onDone(rows.length)
    } else if (rows.length < 2) {
      if (answer.unplaced === true) out.unplaced += rows.length
      out.failed = [...out.failed, ...rows.map((row) => ({ row, reason: answer.refused }))]
      onDone(rows.length)
    } else {
      const half = Math.ceil(rows.length / 2)
      await settle(rows.slice(0, half))
      await settle(rows.slice(half))
    }
  }
  for (const chunk of chunks) {
    out.unplaced = 0
    await settle(chunk)
    if (chunk.length > 1 && out.unplaced === chunk.length) out.stopped = true
  }
  const { unplaced: _, ...settled } = out
  return settled
}
