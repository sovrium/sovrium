/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Deferred, Effect } from 'effect'
import { ReadSetCache } from '@/application/ports/services/read-set-cache'
import {
  SHARED_ROW_COUNTS_ENV_KEY,
  SharedRowCounts,
} from '@/application/ports/services/shared-row-counts'
import type {
  AggregationResult,
  TableReadError,
} from '@/application/ports/repositories/tables/table-repository'
import type { Context } from 'hono'

/** A count being taken, and the value of the write clock when it was asked. */
interface KeptCount {
  readonly moment: number
  readonly counting: Deferred.Deferred<AggregationResult, TableReadError>
}

/**
 * The plain row counts of one request's in-process reads, shared by them
 * (`SharedRowCounts`): each count asked once, the reads asking it together
 * waiting for its answer. Kept for that one request and reader, never past
 * it; a failed count is not kept, and whoever asks next reads again. A count
 * is shared only between reads no write separates: once the write clock has
 * moved, the next read counts again.
 */
export const requestRowCounts = (): SharedRowCounts['Service'] => {
  const kept = new Map<string, KeptCount>()
  return {
    count: (key, read) =>
      Effect.flatMap(ReadSetCache, (cache) =>
        Effect.suspend(() => {
          const moment = cache.moment()
          const known = kept.get(key)
          if (known?.moment === moment) return Deferred.await(known.counting)
          const counting = Deferred.makeUnsafe<AggregationResult, TableReadError>()
          const own: KeptCount = { moment, counting }
          kept.set(key, own)
          return read.pipe(
            Effect.onExit((exit) =>
              Effect.sync(() => {
                if (exit._tag === 'Failure' && kept.get(key) === own) kept.delete(key)
                Deferred.doneUnsafe(counting, exit)
              })
            )
          )
        })
      ),
  }
}

/** The shared counts a dispatched read carries on its `env`, if any. */
const sharedCountsOf = (env: unknown): SharedRowCounts['Service'] | undefined => {
  if (typeof env !== 'object' || env === null) return undefined
  const shared = (env as { readonly [SHARED_ROW_COUNTS_ENV_KEY]?: unknown })[
    SHARED_ROW_COUNTS_ENV_KEY
  ]
  return typeof shared === 'object' && shared !== null && 'count' in shared
    ? (shared as SharedRowCounts['Service'])
    : undefined
}

/**
 * `program` with the shared counts of the request that dispatched this read in
 * process, when it did: a records list and an aggregate of one page's plan then
 * count the same rows once. A read from anywhere else shares nothing.
 */
export const withDispatchedRowCounts =
  (c: Context) =>
  <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
    const shared = sharedCountsOf(c.env)
    return shared === undefined
      ? program
      : program.pipe(Effect.provideService(SharedRowCounts, shared))
  }
