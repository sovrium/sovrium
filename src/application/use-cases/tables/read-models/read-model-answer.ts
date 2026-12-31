/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What every read of a read model shares, whatever its kind: the one 404 and
 * the param refusal, the page asked (`limit`, `offset`), the reader's own
 * order (`sort`), where a page sits among the answer's rows, and the read set
 * the answer names in `X-Sovrium-Read-Set`.
 */

import { Data, Effect } from 'effect'
import { WriteGenerations } from '@/application/ports/services/write-context'
import type { PlannedReadModelSort } from '@/application/ports/repositories/tables/read-model-query-repository'

/** The read model does not exist for this reader: one answer, whatever the reason. */
export class ReadModelNotFoundError extends Data.TaggedError('ReadModelNotFoundError')<{
  readonly readModel: string
}> {}

/** A param, `limit`, `offset` or `sort` the read model refuses, named. */
export class ReadModelParamRefusedError extends Data.TaggedError('ReadModelParamRefusedError')<{
  readonly param: string
  readonly error: string
}> {}

/** Rows per page when none is asked, and the most a page holds. */
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100

/** How deep a page may start: a read model is a screen's read, deep paging is the export's. */
const MAX_OFFSET = 10_000

/** One read's answer, and the tables it read with their generation, for `X-Sovrium-Read-Set`. */
export interface ReadModelAnswer {
  readonly rows: readonly Readonly<Record<string, unknown>>[]
  readonly pagination: ReturnType<typeof paginationOf>
  readonly readSet: readonly { readonly tableName: string; readonly generation: number }[]
}

/** The one 404, as a failure to yield. */
export const notFoundAs = (name: string): Readonly<ReadModelNotFoundError> =>
  new ReadModelNotFoundError({ readModel: name })

/** A param refused by name, as a failure to yield. */
export const refuse = (param: string, error: string): Readonly<ReadModelParamRefusedError> =>
  new ReadModelParamRefusedError({ param, error })

const WHOLE = /^\d{1,9}$/

/** Why `offset` is refused: not a whole number, or deeper than a screen reads. */
const offsetRefusalOf = (offset: string | undefined): string | undefined => {
  if (offset === undefined) return undefined
  if (!WHOLE.test(offset)) return 'The param "offset" must be a whole number from 0'
  return Number(offset) > MAX_OFFSET
    ? `'offset' is at most ${String(MAX_OFFSET)}: narrow the read with a param to reach rows further on`
    : undefined
}

/** The page asked: `limit` 1 to 100 (20 by default), `offset` from 0 to 10,000. */
export const pageOf = Effect.fn('tables.read-model-page')(function* (
  query: Readonly<Record<string, string>>
) {
  const { limit, offset } = query
  if (
    limit !== undefined &&
    (!WHOLE.test(limit) || Number(limit) < 1 || Number(limit) > MAX_LIMIT)
  ) {
    return yield* refuse(
      'limit',
      `The param "limit" must be a whole number from 1 to ${String(MAX_LIMIT)}`
    )
  }
  const offsetRefusal = offsetRefusalOf(offset)
  if (offsetRefusal !== undefined) return yield* refuse('offset', offsetRefusal)
  return {
    limit: limit === undefined ? DEFAULT_LIMIT : Number(limit),
    offset: offset === undefined ? 0 : Number(offset),
  }
})

/** The reader's own order, `<column>:asc|desc`, before it is checked against her columns. */
export const askedSort = (
  raw: string | undefined
): PlannedReadModelSort | undefined | 'malformed' => {
  if (raw === undefined) return undefined
  const match = /^([A-Za-z_][A-Za-z0-9_]*):(asc|desc)$/.exec(raw)
  return match
    ? { column: match[1] ?? '', direction: match[2] === 'desc' ? 'desc' : 'asc' }
    : 'malformed'
}

export const SORT_REFUSAL =
  'The param "sort" must be <column>:asc or <column>:desc, over a column of the answer'

/** Where a page sits among every row of the answer, as the records list says it. */
export const paginationOf = (total: number, limit: number, offset: number) => ({
  page: Math.floor(offset / limit) + 1,
  limit,
  offset,
  total,
  totalPages: Math.ceil(total / limit),
  hasNextPage: offset + limit < total,
  hasPreviousPage: offset > 0,
})

/** The generation of each table the read read, for the read set. */
export const readSetOf = Effect.fn('tables.read-model-read-set')(function* (
  appName: string,
  tables: readonly string[]
) {
  const generations = yield* WriteGenerations
  return yield* Effect.forEach(tables, (tableName) =>
    Effect.map(generations.current(appName, tableName), (generation) => ({
      tableName,
      generation,
    }))
  )
})
