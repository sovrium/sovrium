/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { segmentStarterOf } from './segment-starter'

describe('segmentStarterOf (a resumed segment keeps its starter)', () => {
  test('a run started by hand carries its starter and the hand marker', () => {
    expect(segmentStarterOf({ startedByHand: true, triggeredByUserId: 'user-nadia' })).toEqual({
      startedByHand: true,
      userId: 'user-nadia',
    })
  })

  test('a visitor run carries the guest marker and names nobody', () => {
    expect(
      segmentStarterOf({ startedByHand: true, startedAsGuest: true, triggeredByUserId: null })
    ).toEqual({ startedByHand: true, startedAsGuest: true, userId: undefined })
  })

  test('a hand-started run whose starter was erased stays hand-started', () => {
    expect(segmentStarterOf({ startedByHand: true, triggeredByUserId: null })).toEqual({
      startedByHand: true,
      userId: undefined,
    })
  })

  test('a run nobody started carries no marker at all', () => {
    const starter = segmentStarterOf({ startedByHand: false, triggeredByUserId: 'user-ines' })
    expect(starter).toEqual({ userId: undefined })
    expect('startedByHand' in starter).toBe(false)
  })
})
