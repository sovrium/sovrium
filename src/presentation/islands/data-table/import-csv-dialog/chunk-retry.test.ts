/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { settleChunks, type SendAnswer } from './chunk-retry'

/**
 * A route writing a set all or nothing: refused when it holds a bad row,
 * stopped (no answer) from call `stopAt` on. Records every set it was sent.
 */
const route = (bad: ReadonlySet<number>, stopAt = Infinity) => {
  const calls: (readonly number[])[] = []
  const send = async (rows: readonly number[]): Promise<SendAnswer> => {
    calls.push(rows)
    if (calls.length >= stopAt) return undefined
    return rows.some((row) => bad.has(row))
      ? { refused: 'Field quantity must be a whole number' }
      : { created: rows.length, updated: 0, skipped: 0 }
  }
  return { calls, send }
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

const nowhere = async (): Promise<SendAnswer> => ({ refused: 'No place', unplaced: true })

describe('settleChunks', () => {
  test('splits a refused chunk in halves, writing every row the route accepts', async () => {
    const { calls, send } = route(new Set([1]))
    const settled = await settleChunks([[0, 1, 2]], send)
    expect(calls).toEqual([[0, 1, 2], [0, 1], [0], [1], [2]])
    expect(settled.created).toBe(2)
    expect(settled.failed).toEqual([{ row: 1, reason: 'Field quantity must be a whole number' }])
    expect(settled.stopped).toBe(false)
  })

  test('costs at most 2n − 2 calls after the refused one, every row refused', async () => {
    const { calls, send } = route(new Set(range(0, 100)))
    const settled = await settleChunks([range(0, 100)], send)
    expect(calls.length - 1).toBe(198)
    expect(settled.failed).toHaveLength(100)
    expect(settled.created).toBe(0)
  })

  test('tells of each row once, when it is written or refused for good', async () => {
    const { send } = route(new Set([1]))
    const told: number[] = []
    await settleChunks(
      [
        [0, 1, 2],
        [3, 4],
      ],
      send,
      (rows) => told.push(rows)
    )
    expect(told).toEqual([1, 1, 1, 2])
  })

  test('tells of no row it could not confirm', async () => {
    const { send } = route(new Set(), 2)
    const told: number[] = []
    await settleChunks(
      [
        [0, 1],
        [2, 3],
      ],
      send,
      (rows) => told.push(rows)
    )
    expect(told).toEqual([2])
  })

  test('takes a refused chunk of one row as final', async () => {
    const { calls, send } = route(new Set([7]))
    const settled = await settleChunks([[7]], send)
    expect(calls).toEqual([[7]])
    expect(settled.failed).toEqual([{ row: 7, reason: 'Field quantity must be a whole number' }])
  })

  test('stops at the first answer that is not a write or a refusal, every unconfirmed row reported', async () => {
    // The third call is refused by the budget: the second half and the later chunk are never sent.
    const { calls, send } = route(new Set([0]), 3)
    const settled = await settleChunks(
      [
        [0, 1, 2, 3],
        [4, 5],
      ],
      send
    )
    expect(calls).toEqual([[0, 1, 2, 3], [0, 1], [0]])
    expect(settled.stopped).toBe(true)
    expect(settled.failed.map(({ row }) => row)).toEqual([0, 1, 2, 3, 4, 5])
    expect(settled.failed.every(({ reason }) => reason === undefined)).toBe(true)
    expect(settled.created).toBe(0)
  })

  test('stops after a chunk none of whose rows has a place, sending no later one', async () => {
    const sent: (readonly number[])[] = []
    const settled = await settleChunks([range(0, 4), range(4, 8)], (rows) => {
      sent.push(rows)
      return nowhere()
    })
    expect(sent).toHaveLength(7)
    expect(settled.stopped).toBe(true)
    expect(settled.failed.map(({ reason }) => reason)).toEqual([
      ...Array.from({ length: 4 }, () => 'No place'),
      ...Array.from({ length: 4 }, () => undefined),
    ])
  })

  test('goes on after a chunk where one row alone has no place, or that is one such row', async () => {
    const { send } = route(new Set())
    const settled = await settleChunks([[0], range(1, 4), range(4, 8)], (rows) =>
      rows.includes(0) || rows.includes(2) ? nowhere() : send(rows)
    )
    expect(settled.stopped).toBe(false)
    expect(settled.created).toBe(6)
    expect(settled.failed.map(({ row }) => row)).toEqual([0, 2])
  })

  test('writes every chunk when nothing is refused, one call each', async () => {
    const { calls, send } = route(new Set())
    const settled = await settleChunks([range(0, 3), range(3, 5)], send)
    expect(calls).toHaveLength(2)
    expect(settled).toEqual({ created: 5, updated: 0, skipped: 0, failed: [], stopped: false })
  })
})
