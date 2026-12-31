/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { moveCounts, settleCounts } from './apply-write-counts'
import { createIslandQueryClient } from './query-client'
import type { PlannedReads } from './planned-query'

const boardReads: PlannedReads = { reads: ['orders'], class: 'rows', rows: { table: 'orders' } }

/** A board's key: plain but for its grouping (`use-records-query.ts`'s order). */
const plainBoard = [
  'kanban-records',
  'orders',
  undefined,
  undefined,
  undefined,
  1000,
  { groupBy: 'status' },
]
const filteredBoard = [
  'kanban-records',
  'orders',
  undefined,
  'f',
  undefined,
  1000,
  { groupBy: 'status' },
]

const records = [
  { id: 1, title: 'Oak table', status: 'Quoted' },
  { id: 2, title: 'Walnut counter', status: 'Confirmed' },
  { id: 3, title: 'Maple bench', status: 'Confirmed' },
]
const counted = [
  { name: 'Quoted', count: 1 },
  { name: 'Confirmed', count: 2 },
]

const boardWith = (key: readonly unknown[], groups: readonly unknown[] = counted) => {
  const client = createIslandQueryClient()
  client.getQueryCache().build(client, { queryKey: key, meta: boardReads })
  client.setQueryData(key, { records, total: 3, countedGroups: groups })
  return client
}

const countsIn = (client: ReturnType<typeof createIslandQueryClient>, key: readonly unknown[]) =>
  (client.getQueryData(key) as { readonly countedGroups: readonly { readonly count: number }[] })
    .countedGroups

describe('the counts by group a write moves with its cards', () => {
  test('a delete takes one from the group its record stood in, and a refusal puts it back', () => {
    const client = boardWith(plainBoard)
    const moved = moveCounts(client, 'Orders', ['2'])
    expect(countsIn(client, plainBoard).map((group) => group.count)).toEqual([1, 1])
    settleCounts(client, moved, true)
    expect(countsIn(client, plainBoard).map((group) => group.count)).toEqual([1, 2])
  })

  test('an edit of the grouping field moves one from the old group to the new', () => {
    const client = boardWith(plainBoard)
    moveCounts(client, 'orders', ['1'], { status: 'Confirmed' })
    expect(countsIn(client, plainBoard).map((group) => group.count)).toEqual([0, 3])
  })

  test('an edit leaving the grouping field alone moves nothing', () => {
    const client = boardWith(plainBoard)
    const moved = moveCounts(client, 'orders', ['1'], { title: 'Ash' })
    expect(moved).toEqual([])
    expect(countsIn(client, plainBoard).map((group) => group.count)).toEqual([1, 2])
  })

  test('a refusal leaves counts that something else moved since', () => {
    const client = boardWith(plainBoard)
    const moved = moveCounts(client, 'orders', ['2'])
    // The board was read again meanwhile: its counts are the server's
    client.setQueryData(plainBoard, {
      records,
      total: 3,
      countedGroups: counted.map((g) => ({ ...g })),
    })
    settleCounts(client, moved, true)
    expect(countsIn(client, plainBoard).map((group) => group.count)).toEqual([1, 2])
  })

  test('a board whose question is not plain, or a group it does not count, is read again, not moved', () => {
    const filtered = boardWith(filteredBoard)
    const unsure = moveCounts(filtered, 'orders', ['2'])
    expect(unsure.filter((one) => one.after === undefined)).toHaveLength(1)
    expect(countsIn(filtered, filteredBoard).map((group) => group.count)).toEqual([1, 2])

    const partial = boardWith(plainBoard, [{ name: 'Quoted', count: 1 }])
    const missing = moveCounts(partial, 'orders', ['1'], {
      status: 'Delivered',
    })
    expect(missing.filter((one) => one.after === undefined)).toHaveLength(1)
    expect(countsIn(partial, plainBoard).map((group) => group.count)).toEqual([1])
  })

  test('a refused delete of cards in two columns puts both counts back', () => {
    const client = boardWith(plainBoard)
    const moved = moveCounts(client, 'orders', ['1', '2'])
    expect(countsIn(client, plainBoard).map((group) => group.count)).toEqual([0, 1])
    settleCounts(client, moved, true)
    expect(countsIn(client, plainBoard).map((group) => group.count)).toEqual([1, 2])
  })

  test('a board holding one page, not the deleted record, is read again once answered', () => {
    const client = createIslandQueryClient()
    client.getQueryCache().build(client, { queryKey: plainBoard, meta: boardReads })
    client.setQueryData(plainBoard, { records, total: 4000, countedGroups: counted })
    const moved = moveCounts(client, 'orders', ['9'])
    expect(moved.filter((one) => one.after === undefined)).toHaveLength(1)
  })

  test('an edit of the grouping field on a board whose question is not plain is read again', () => {
    const client = boardWith(filteredBoard)
    const moved = moveCounts(client, 'orders', ['1'], {
      status: 'Confirmed',
    })
    expect(moved.filter((one) => one.after === undefined)).toHaveLength(1)
  })

  test('a refusal no answer came for reads again the counts another write moved since', () => {
    const client = boardWith(plainBoard)
    const first = moveCounts(client, 'orders', ['1'], {
      status: 'Confirmed',
    })
    moveCounts(client, 'orders', ['2'])
    const query = client.getQueryCache().find({ queryKey: plainBoard, exact: true })
    settleCounts(client, first, true)
    expect(query?.state.isInvalidated).toBe(true)
  })

  test('a board in an order of its own moves its counts in place: an order moves no card to another column', () => {
    const sorted = [
      'kanban-records',
      'orders',
      undefined,
      undefined,
      's',
      1000,
      { groupBy: 'status' },
    ]
    const client = boardWith(sorted)
    moveCounts(client, 'orders', ['2'])
    expect(countsIn(client, sorted).map((group) => group.count)).toEqual([1, 1])
  })

  test('a list counting nothing holds nothing to move', () => {
    const client = createIslandQueryClient()
    client.getQueryCache().build(client, { queryKey: ['grid'], meta: boardReads })
    client.setQueryData(['grid'], { records, total: 3 })
    expect(moveCounts(client, 'orders', ['1'])).toEqual([])
  })

  test('a refusal the server answered leaves a list moved since to the read it makes', () => {
    const client = boardWith(plainBoard)
    const first = moveCounts(client, 'orders', ['1'], { status: 'Confirmed' })
    moveCounts(client, 'orders', ['2'])
    settleCounts(client, first, true, true)
    const query = client.getQueryCache().find({ queryKey: plainBoard, exact: true })
    expect(query?.state.isInvalidated).toBe(false)
  })

  test('a filtered board holding every card of its result is not read for a record it does not hold', () => {
    const client = boardWith(filteredBoard)
    expect(moveCounts(client, 'orders', ['9'])).toEqual([])
  })
})
