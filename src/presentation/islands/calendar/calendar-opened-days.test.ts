/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query'
import { describe, expect, test } from 'bun:test'
import { closeDayIn, keptDaysIn, keptPages, openDayIn, openedIn } from './calendar-opened-days'

const december = { start: '2026-11-30', end: '2027-01-11' }
const january = { start: '2026-12-28', end: '2027-02-08' }
const dayKey = (day: string | undefined) => ['calendar-day-records', { day }]

describe('the opened days of a period', () => {
  test('opening a day makes it the open one; opening another keeps the first one read', () => {
    const first = openDayIn(undefined, december, '2026-12-16')
    expect(first.open).toBe('2026-12-16')
    const second = openDayIn(first, december, '2026-12-17')
    expect(second.open).toBe('2026-12-17')
    expect(second.read).toEqual(['2026-12-16', '2026-12-17'])
    expect(keptDaysIn(second, december)).toEqual(['2026-12-16'])
    // Opened again: the open one, not read twice.
    const again = openDayIn(second, december, '2026-12-16')
    expect(again.read).toEqual(['2026-12-16', '2026-12-17'])
    expect(keptDaysIn(again, december)).toEqual(['2026-12-17'])
  })

  test('closing leaves no day open and keeps what it read', () => {
    const opened = openDayIn(undefined, december, '2026-12-16')
    const closed = closeDayIn(opened)
    expect(closed?.open).toBeUndefined()
    expect(keptDaysIn(closed, december)).toEqual(['2026-12-16'])
    expect(closeDayIn(undefined)).toBeUndefined()
  })

  test('closing a named day closes only that one', () => {
    const second = openDayIn(openDayIn(undefined, december, '2026-12-16'), december, '2026-12-17')
    expect(closeDayIn(second, '2026-12-16')?.open).toBe('2026-12-17')
    expect(closeDayIn(second, '2026-12-17')?.open).toBeUndefined()
  })

  test('another period starts afresh: nothing open, nothing kept', () => {
    const opened = openDayIn(undefined, december, '2026-12-16')
    expect(openedIn(opened, january)).toEqual({ window: january, open: undefined, read: [] })
    expect(keptDaysIn(opened, january)).toEqual([])
    expect(openDayIn(opened, january, '2027-01-04').read).toEqual(['2027-01-04'])
  })
})

describe('keptPages', () => {
  const pages = [{ records: [{ id: 1 }] }]

  test('a kept read shows its pages while it is fresh', () => {
    expect(keptPages({ status: 'success', isInvalidated: false, data: { pages } })).toBe(pages)
  })

  test('nothing from a read never answered, cancelled, gone, or staled by a write', () => {
    expect(keptPages(undefined)).toEqual([])
    expect(keptPages({ status: 'pending', isInvalidated: false })).toEqual([])
    expect(keptPages({ status: 'success', isInvalidated: true, data: { pages } })).toEqual([])
  })
})

describe('leaving the open day', () => {
  test('the observer moving to the closed key aborts the page in flight and stops observing it', async () => {
    const client = new QueryClient()
    const signals: AbortSignal[] = []
    const options = (day: string | undefined) => ({
      queryKey: dayKey(day),
      enabled: day !== undefined,
      initialPageParam: 0,
      getNextPageParam: () => undefined,
      queryFn: ({ signal }: { readonly signal: AbortSignal }) => {
        signals.push(signal)
        return new Promise<never>(() => undefined)
      },
    })
    const observer = new InfiniteQueryObserver(client, options('2026-12-16'))
    const unsubscribe = observer.subscribe(() => undefined)
    await Promise.resolve()
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(false)
    // The list closed: the open day is gone from the key, as `useOpenedDay` asks it.
    observer.setOptions(options(undefined))
    expect(signals[0]?.aborted).toBe(true)
    const day = client.getQueryCache().find({ queryKey: dayKey('2026-12-16'), exact: true })
    expect(day?.getObserversCount()).toBe(0)
    expect(observer.getCurrentResult().hasNextPage).toBe(false)
    unsubscribe()
    client.clear()
  })
})
