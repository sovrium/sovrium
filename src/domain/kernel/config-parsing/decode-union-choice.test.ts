/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pickBestBranch } from './decode-union-choice'
import type { Candidate } from './decode-findings'

const scored = (score: number): Candidate => ({ findings: [], score })

describe('pickBestBranch', () => {
  test('keeps the highest score and, on a tie, the first member', () => {
    const [low, high, alsoHigh] = [scored(1), scored(5), scored(5)]
    expect(pickBestBranch([low, high, alsoHigh])).toBe(high)
  })

  test('answers an empty candidate for an empty union', () => {
    expect(pickBestBranch([])).toEqual({ findings: [], score: 0 })
  })
})
