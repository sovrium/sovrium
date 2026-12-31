/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, test } from 'bun:test'
import { refreshGridQuery } from './use-sort-refusal'

/** A query whose FIRST read hangs until released, counting its invocations. */
const makeHangingQuery = () => {
  const state = { calls: 0, release: undefined as undefined | (() => void) }
  const queryFn = async () => {
    state.calls += 1
    if (state.calls === 1) {
      await new Promise<void>((resolve) => {
        state.release = resolve
      })
    }
    return { rows: state.calls }
  }
  return { state, queryFn }
}

/** Mount an observer so the query is ACTIVE, and let its first fetch go out. */
const startFirstRead = async (queryClient: QueryClient, queryFn: () => Promise<unknown>) => {
  const queryKey = ['system-rows', '/api/admin/buckets/uploads/files'] as const
  const observer = new QueryObserver(queryClient, { queryKey, queryFn, retry: false })
  const unsubscribe = observer.subscribe(() => undefined)
  await new Promise((resolve) => setTimeout(resolve, 10))
  return { queryKey, unsubscribe }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/**
 * Pins the ONE library behaviour {@link refreshGridQuery} exists to defeat:
 * while a query's FIRST read is in flight, `invalidateQueries` never reaches
 * the network, because `Query.fetch` gates its cancel-and-refetch branch on
 * `state.data !== undefined` and otherwise returns the in-flight promise.
 *
 * No DOM and no React are involved — `QueryClient` is framework-agnostic, so
 * the mechanism is reachable directly. The first test is the CONTROL that
 * documents the library behaviour; the second asserts that {@link
 * refreshGridQuery} defeats it.
 */
describe('refreshGridQuery', () => {
  test('CONTROL: invalidateQueries alone never reaches the network mid-first-read', async () => {
    const queryClient = new QueryClient()
    const { state, queryFn } = makeHangingQuery()
    const { queryKey, unsubscribe } = await startFirstRead(queryClient, queryFn)

    expect(state.calls).toBe(1)
    // NOT awaited: its promise resolves only when the in-flight read it deduped
    // against does, which is exactly the trap being documented.
    void queryClient.invalidateQueries({ queryKey })
    await settle()

    // Still one — the invalidation was swallowed by the in-flight first read.
    expect(state.calls).toBe(1)

    state.release?.()
    unsubscribe()
    queryClient.clear()
  })

  test('issues a second read while the first is still in flight', async () => {
    const queryClient = new QueryClient()
    const { state, queryFn } = makeHangingQuery()
    const { queryKey, unsubscribe } = await startFirstRead(queryClient, queryFn)

    expect(state.calls).toBe(1)
    await refreshGridQuery(queryClient, queryKey)
    await settle()

    expect(state.calls).toBe(2)

    state.release?.()
    unsubscribe()
    queryClient.clear()
  })

  test('still re-reads a query that already holds data', async () => {
    const queryClient = new QueryClient()
    const counter = { calls: 0 }
    const queryKey = ['system-rows', 'settled'] as const
    const queryFn = async () => {
      counter.calls += 1
      return { rows: counter.calls }
    }
    const observer = new QueryObserver(queryClient, { queryKey, queryFn, retry: false })
    const unsubscribe = observer.subscribe(() => undefined)
    await settle()
    expect(counter.calls).toBe(1)

    await refreshGridQuery(queryClient, queryKey)
    await settle()

    expect(counter.calls).toBe(2)
    unsubscribe()
    queryClient.clear()
  })
})
