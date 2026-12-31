/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A batch of reads (`POST /api/reads`): each read answered as the `GET` it
 * stands for answers the caller.
 *
 * Nothing here reads a table or shapes a body. Each read naming one of the
 * batchable read routes is handed to {@link BatchedReadDispatch}, which sends
 * it through the app as the caller; any other path gets the app's
 * unknown-address answer, whether or not such a route exists. Two reads of the
 * same path and query are read once and share the answer. The batch spends
 * one read of the caller's budget per distinct read, all before any read runs,
 * or none.
 */

import { Effect } from 'effect'
import {
  BatchedReadDispatch,
  type BatchedReadAnswer,
  type BatchedReadQueryValue,
} from '@/application/ports/services/batched-read-dispatch'
import { isBatchableReadPath } from '@/domain/models/api/tables/batch-read-paths'
import type { BatchReadAnswer, BatchReadEntry } from '@/domain/models/api/tables/batch-reads'

/** At most this many reads of one batch run at once. */
const BATCH_READS_CONCURRENCY = 8

type Query = Readonly<Record<string, BatchedReadQueryValue>>

/** One distinct read of a batch: its path and query, and the address two identical reads share. */
interface DistinctRead {
  readonly address: string
  readonly path: string
  readonly query: Query
}

/**
 * The address a read is shared under: its path and its parameters in sorted
 * order, each parameter's values in the order sent (a repeated parameter's
 * order can matter to its route).
 */
const addressOf = (path: string, query: Query): string =>
  JSON.stringify([
    path,
    Object.entries(query)
      .map(([name, value]): readonly [string, readonly string[]] => [
        name,
        typeof value === 'string' ? [value] : value,
      ])
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ])

/** The distinct batchable reads of a batch, in the order first sent. */
const distinctReads = (reads: readonly BatchReadEntry[]): readonly DistinctRead[] => [
  ...new Map(
    reads
      .filter((read) => isBatchableReadPath(read.path))
      .map((read): readonly [string, DistinctRead] => {
        const query = read.query ?? {}
        const address = addressOf(read.path, query)
        return [address, { address, path: read.path, query }]
      })
  ).values(),
]

/**
 * Answer every read of a batch, in the order sent, each under its key.
 *
 * Fails with `ReadBudgetExceededError` before any read runs when the distinct
 * reads do not fit in what is left of the caller's read budget, and with
 * `BatchedReadDispatchError` when the app could not be asked at all.
 */
export const runBatchReads = Effect.fn('tables.batch-reads')(function* (
  reads: readonly BatchReadEntry[]
) {
  const dispatch = yield* BatchedReadDispatch
  const distinct = distinctReads(reads)
  yield* dispatch.admit(distinct.length)
  const answered = yield* Effect.forEach(
    distinct,
    (read) =>
      Effect.map(
        dispatch.read(read.path, read.query),
        (answer): readonly [string, BatchedReadAnswer] => [read.address, answer]
      ),
    { concurrency: BATCH_READS_CONCURRENCY }
  )
  const byAddress = new Map(answered)
  return reads.map((read): BatchReadAnswer => {
    const answer = isBatchableReadPath(read.path)
      ? byAddress.get(addressOf(read.path, read.query ?? {}))
      : undefined
    const { status, body } = answer ?? dispatch.unknownAddress
    return { key: read.key, status, body }
  })
})
