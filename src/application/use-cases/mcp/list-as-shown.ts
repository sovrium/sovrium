/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One page of a raw list, filtered on what its rows show. The database compares
 * a `where` with what is stored; a row whose cell is shown otherwise, `***` in it
 * for one, does not match what its reader sees and is left out. The page is then
 * filled from the rows that follow, so an empty page is still the end.
 */

import { Effect } from 'effect'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import type { McpInternalListQuery } from '@/application/ports/repositories/mcp/mcp-internals-repository'

type Row = Readonly<Record<string, unknown>>

/** How many rows are read at once to fill a page some rows were left out of. */
const REFILL_ROWS = 1000

/** How a list is read, and how its rows are shown. */
export interface ShownList<E, R, ShowE = E, ShowR = R> {
  readonly read: (query: McpInternalListQuery) => Effect.Effect<readonly Row[], E, R>
  /** The rows as they are answered, each under the `id` it was read with. */
  readonly show: (rows: readonly Row[]) => Effect.Effect<readonly Row[], ShowE, ShowR>
}

const textOf = (cell: unknown): string | undefined =>
  JSON.stringify(typeof cell === 'string' ? parseJsonOr(cell, cell) : cell)

/** Whether a cell is shown as it is stored, its JSON spelled either way. */
const isShownAsStored = (stored: unknown, shown: unknown): boolean =>
  Object.is(stored, shown) || textOf(stored) === textOf(shown)

/** The rows of `shown` that match `where` as they are shown. */
const matchingAsShown = (
  where: McpInternalListQuery['where'],
  stored: readonly Row[],
  shown: readonly Row[]
): readonly Row[] => {
  if (where.length === 0) return shown
  const storedById = new Map(stored.map((row) => [row['id'], row]))
  return shown.filter((row) =>
    where.every(({ column }) => isShownAsStored(storedById.get(row['id'])?.[column], row[column]))
  )
}

const fillPage = <E, R, ShowE, ShowR>(
  query: McpInternalListQuery,
  list: ShownList<E, R, ShowE, ShowR>,
  kept: readonly Row[],
  wanted: number
): Effect.Effect<readonly Row[], E | ShowE, R | ShowR> =>
  Effect.gen(function* () {
    const stored = yield* list.read(query)
    const matching = matchingAsShown(query.where, stored, yield* list.show(stored))
    const page = [...kept, ...matching].slice(0, wanted)
    const last = stored.at(-1)
    const ended = stored.length < query.limit || last === undefined
    // Without a filter, the page is what was read: nothing was left out of it.
    if (query.where.length === 0 || ended || page.length === wanted) return page
    const next = { ...query, limit: REFILL_ROWS, after: String(last['id']) }
    return yield* fillPage(next, list, page, wanted)
  })

/** One page of `list`, for a query the caller has already validated. */
export const listAsShown = <E, R, ShowE, ShowR>(
  query: McpInternalListQuery,
  list: ShownList<E, R, ShowE, ShowR>
): Effect.Effect<readonly Row[], E | ShowE, R | ShowR> =>
  fillPage(query, list, [], query.limit).pipe(Effect.withSpan('mcp.list-as-shown'))
