/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { EMBED_HISTORY_MAX_CHARACTERS, latestTurnsWithin } from './embed-history-service'

const turn = (mark: string, length: number) => ({ role: 'visitor', text: mark.padEnd(length, '.') })

describe('latestTurnsWithin', () => {
  test('keeps the latest turns that fit together, in order, and leaves out the earliest', () => {
    const turns = [turn('first', 9000), turn('second', 9000), turn('third', 9000)]
    const kept = latestTurnsWithin(turns, EMBED_HISTORY_MAX_CHARACTERS)
    expect(kept.map((entry) => entry.text.slice(0, 6))).toEqual(['second', 'third.'])
  })

  test('stops at the first turn that does not fit, never skipping over it', () => {
    const turns = [turn('a', 10), turn('b', 15_000), turn('c', 6000)]
    expect(latestTurnsWithin(turns, EMBED_HISTORY_MAX_CHARACTERS).map((e) => e.text[0])).toEqual([
      'c',
    ])
  })

  test('keeps everything that fits, and nothing of an empty history', () => {
    expect(latestTurnsWithin([turn('a', 10), turn('b', 10)], 100)).toHaveLength(2)
    expect(latestTurnsWithin([], 100)).toEqual([])
  })
})
