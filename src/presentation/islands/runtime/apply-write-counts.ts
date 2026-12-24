/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rowListsOf, rowsOf, type Row } from './apply-write-rows'
import { groupedBy, recounted, totalOf } from './list-question'
import type { Query, QueryClient } from '@tanstack/react-query'

/**
 * The counts a list asks the server to make by group (a board's column badges,
 * `countedGroups`), moved by the page's own write before its answer as the
 * write entry point (`apply-write.ts`) moves the cards: a delete takes one from
 * the group each card stood in, an edit of a grouping field moves one from the
 * old group to the new. A create moves nothing: no card shows before its answer.
 *
 * Only a list whose question is plain but for its grouping and its order
 * (`list-question.ts`, as for other people's changes), holding each written
 * record or every record of its result, is moved in place, and a refusal puts
 * its counts back. Any other list whose counts the write may move, or a group
 * the list does not count, is read again once the write is answered: a count
 * the browser cannot be sure of is never shown.
 */

/**
 * What a write did to the counts of the page, one entry per counting list it
 * reached: moved in place (`before`, `after`), or to read again once answered.
 */
export type CountsMoved = readonly {
  readonly query: Query
  readonly before?: unknown
  readonly after?: unknown
}[]

const countsOf = (data: unknown): unknown =>
  (data as { readonly countedGroups?: unknown } | undefined)?.countedGroups

/** Read a list again, joining a read already on its way. */
const reread = (client: QueryClient, query: Query): void =>
  void client.invalidateQueries({ queryKey: query.queryKey, exact: true }, { cancelRefetch: false })

/**
 * `data` with `row` out of its group's count, and in the one `values` name
 * when they move it; `undefined` when a group it names is not counted.
 */
const regrouped = (data: unknown, row: Row, by: readonly string[], values?: Row): unknown => {
  const to = values && { ...row, ...values }
  if (to && by.every((field) => String(row[field]) === String(to[field]))) return data
  const less = recounted(data, row, by, -1)
  return to && less ? recounted(less, to, by, 1) : less
}

/** The fields a list asks the server to count by (`groupBy`), plain or not. */
const countedBy = (key: readonly unknown[]): readonly string[] =>
  String((key[6] as { readonly groupBy?: unknown } | undefined)?.groupBy ?? '').split(',')

/**
 * A counting list's answer once the write moved the records `ids` it holds:
 * the answer itself when no count moves, `undefined` when the list must read
 * again (its question is not plain, it may count a record it does not hold, a
 * group it does not count).
 */
const countsAfter = (query: Query, ids: readonly string[], values?: Row): unknown => {
  const { data } = query.state
  const key = query.queryKey
  const rows = rowsOf(data, 'records')
  const held = rows.filter((row) => ids.includes(String(row['id'])))
  // A written record it may count but does not hold: only the server knows its group.
  if (held.length < ids.length && rows.length < (totalOf(data) ?? Infinity)) return undefined
  // Its order moves no card to another group: only its other questions are the server's.
  const by = groupedBy([...key.slice(0, 4), undefined, ...key.slice(5)])
  // A question the browser cannot answer: read again, unless the write touches none of its records.
  if (!by) return values || held.length > 0 ? undefined : data
  return held.reduce((counts: unknown, row) => regrouped(counts, row, by, values), data)
}

/**
 * Move the counts of every list of `table` counting by group, from where each
 * record `ids` stood: it leaves its group (a delete, `values` undefined) or
 * takes `values`, moving one to the group they name when it is another. Called
 * before the cards move, so each list still holds them as it read them.
 */
export const moveCounts = (
  client: QueryClient,
  table: string,
  ids: readonly string[],
  values?: Row
): CountsMoved =>
  rowListsOf(client, table).flatMap((query) => {
    const { data } = query.state
    // A list counting nothing, or an edit of no field it counts by.
    if (
      countsOf(data) === undefined ||
      (values && !countedBy(query.queryKey).some((field) => field in values))
    ) {
      return []
    }
    const after = countsAfter(query, ids, values)
    if (after === data) return []
    if (!after) return [{ query }]
    // The counts as the cache keeps them (it shares what did not change): a refusal compares those.
    client.setQueryData(query.queryKey, after)
    return [{ query, before: countsOf(data), after: countsOf(query.state.data) }]
  })

/**
 * The write was answered: what could not be moved in place reads again, once.
 * Or refused: each list's counts go back to what they were, unless something
 * has moved them since; such a list reads again, unless the refusal already
 * reads the table again (`readsAgain`).
 */
export const settleCounts = (
  client: QueryClient,
  counts: CountsMoved,
  refused: boolean,
  readsAgain = false
): void => {
  counts.forEach(({ query, before, after }) => {
    if (after === undefined) {
      if (!refused) reread(client, query)
    } else if (refused && countsOf(query.state.data) === after) {
      client.setQueryData(query.queryKey, {
        ...(query.state.data as object),
        countedGroups: before,
      })
    } else if (refused && !readsAgain) reread(client, query)
  })
}
