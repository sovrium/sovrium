/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { chunksOf, inTurn, STATEMENT_SLICE } from './statement-slices'

describe('a list sent to the database in slices', () => {
  test('keeps every item once, in order, in slices one statement can bind', () => {
    const ids = Array.from({ length: STATEMENT_SLICE * 2 + 1 }, (_, index) => String(index))
    const slices = chunksOf(ids)
    expect(slices.map((slice) => slice.length)).toEqual([STATEMENT_SLICE, STATEMENT_SLICE, 1])
    expect(slices.flat()).toEqual(ids)
  })

  test('is no slice at all for no item, so no statement is sent', () => {
    expect(chunksOf([])).toEqual([])
  })
})

describe('statements run in turn', () => {
  test('start one after the other has ended, and answer in order', async () => {
    const events: string[] = []
    const answers = await inTurn(['a', 'b'], async (item) => {
      events.push(`${item} starts`)
      await Promise.resolve()
      events.push(`${item} ends`)
      return item.toUpperCase()
    })
    expect(events).toEqual(['a starts', 'a ends', 'b starts', 'b ends'])
    expect(answers).toEqual(['A', 'B'])
  })

  test('stop at the first that fails', async () => {
    const ran: string[] = []
    const failing = inTurn(['a', 'b'], (item) => {
      ran.push(item)
      return Promise.reject(new Error(item))
    })
    await expect(failing).rejects.toThrow('a')
    expect(ran).toEqual(['a'])
  })
})
