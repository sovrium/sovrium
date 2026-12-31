/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { createIslandQueryClient } from '../runtime/query-client'
import { READ_AHEAD_HEADERS, readAhead } from '../runtime/read-ahead'
import { runDataTableFetch, type ResolvedQuery } from './data-table-fetch'
import type { PlannedReads } from '../runtime/planned-query'

/**
 * A page read ahead is marked as a prefetch, the way a link prefetch is; the
 * read a page needs now is not, and neither is the read of a turn whose page
 * read ahead was dropped before it was shown.
 */

const meta: PlannedReads = { reads: ['orders'], class: 'rows', rows: { table: 'orders' } }

const page = (pageIndex: number): ResolvedQuery => ({
  table: 'orders',
  pagination: { pageIndex, pageSize: 25 },
  globalFilter: '',
})

/** The prefetch mark of every request sent on the global `fetch`, in order. */
const captureMarks = () => {
  const marks: (string | null)[] = []
  const spy = spyOn(globalThis, 'fetch').mockImplementation(((
    _input: unknown,
    init?: RequestInit
  ) => {
    marks.push(new Headers(init?.headers).get('X-Sovrium-Prefetch'))
    return Promise.resolve(Response.json({ records: [], total: 60 }))
  }) as typeof fetch)
  return { marks, spy }
}

let restore: (() => void) | undefined
afterEach(() => restore?.())

describe('a page read ahead', () => {
  test('marks its request as a prefetch, with the link prefetch header', async () => {
    const { marks, spy } = captureMarks()
    restore = () => spy.mockRestore()
    const client = createIslandQueryClient()
    readAhead(client, {
      queryKey: ['orders', 2],
      queryFn: ({ headers, signal }) => runDataTableFetch(page(1), headers, false, signal),
      meta,
    })
    await client.getQueryCache().find({ queryKey: ['orders', 2] })?.promise
    expect(READ_AHEAD_HEADERS).toEqual({ 'X-Sovrium-Prefetch': '1' })
    expect(marks).toEqual(['1'])
  })

  test('leaves the read a page needs now unmarked', async () => {
    const { marks, spy } = captureMarks()
    restore = () => spy.mockRestore()
    await runDataTableFetch(page(0))
    expect(marks).toEqual([null])
  })

  test('once dropped, leaves the turn to read the page as an ordinary read', async () => {
    const { marks, spy } = captureMarks()
    restore = () => spy.mockRestore()
    const client = createIslandQueryClient()
    readAhead(client, {
      queryKey: ['orders', 2],
      queryFn: ({ headers, signal }) => runDataTableFetch(page(1), headers, false, signal),
      meta,
    })
    await client.getQueryCache().find({ queryKey: ['orders', 2] })?.promise
    client.removeQueries({ queryKey: ['orders', 2] })
    await client.fetchQuery({
      queryKey: ['orders', 2],
      queryFn: () => runDataTableFetch(page(1)),
    })
    expect(marks).toEqual(['1', null])
  })

  test('once stale, is read again by the turn without the mark', async () => {
    const { marks, spy } = captureMarks()
    restore = () => spy.mockRestore()
    const client = createIslandQueryClient()
    readAhead(client, {
      queryKey: ['orders', 2],
      queryFn: ({ headers, signal }) => runDataTableFetch(page(1), headers, false, signal),
      meta,
    })
    await client.getQueryCache().find({ queryKey: ['orders', 2] })?.promise
    client
      .getQueryCache()
      .find({ queryKey: ['orders', 2] })
      ?.setState({ isInvalidated: true })
    await client.fetchQuery({
      queryKey: ['orders', 2],
      queryFn: () => runDataTableFetch(page(1)),
      staleTime: 0,
    })
    expect(marks).toEqual(['1', null])
  })
})
