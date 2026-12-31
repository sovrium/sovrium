/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The capture policy, and the report-only signal that a pin has outlived it.
 *
 * `planParts` keeps its own tests in `capture-console.test.ts`, where the
 * splitting behaviour is exercised beside the capture that applies it; what is
 * asserted here is the DEFAULT policy the comparer second-guesses, and the
 * redundancy verdict built on it.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_DPR,
  DEFAULT_MAX_PART,
  defaultCapturePolicy,
  pinIsRedundant,
  wasPinned,
} from './capture-policy'

describe('defaultCapturePolicy', () => {
  test('a page that fits is one image at the default scale', () => {
    expect(defaultCapturePolicy(2133)).toEqual({ dpr: DEFAULT_DPR, parts: 0 })
    expect(defaultCapturePolicy(DEFAULT_MAX_PART)).toEqual({ dpr: DEFAULT_DPR, parts: 0 })
  })

  test('a page over the ceiling drops to DPR 1 and splits', () => {
    // The capture shoots at DPR 2 first, gets no files, and re-shoots at 1.
    expect(defaultCapturePolicy(DEFAULT_MAX_PART + 1)).toEqual({ dpr: 1, parts: 2 })
    expect(defaultCapturePolicy(43_571)).toEqual({ dpr: 1, parts: 6 })
  })
})

describe('wasPinned', () => {
  test('is read off the manifest, so a command-line band counts too', () => {
    // No map would show a `--max-part-height` typed by hand, and it is exactly
    // as liable to have outlived its reason.
    expect(wasPinned({ maxPartHeight: 4000 })).toBe(true)
    expect(wasPinned({ maxPartHeight: DEFAULT_MAX_PART })).toBe(false)
    expect(wasPinned({})).toBe(false)
  })
})

describe('pinIsRedundant', () => {
  test('a pinned pair that now aligns at the default', () => {
    // Both sides give 6 parts at the default, so the band is doing nothing, and
    // only a comparison of BOTH heights can say so.
    expect(
      pinIsRedundant(
        { cssHeight: 43_571, maxPartHeight: 8400, dpr: 1, parts: 6 },
        { cssHeight: 42_750, maxPartHeight: 8400, dpr: 1, parts: 6 }
      )
    ).toBe(true)
  })

  test('a pin that is still doing its job is NOT redundant', () => {
    // `code` before the spacer merge: the console cleared the ceiling and split
    // 2/2 while the shorter board would not have split at all.
    expect(
      pinIsRedundant(
        { cssHeight: 8121, maxPartHeight: 4000 },
        { cssHeight: 6482, maxPartHeight: 4000 }
      )
    ).toBe(false)
  })

  test('an unpinned pair is never reported, however it aligns', () => {
    // There is nothing to remove, so a line about it would be pure noise.
    expect(pinIsRedundant({ cssHeight: 2133 }, { cssHeight: 2100 })).toBe(false)
    expect(
      pinIsRedundant(
        { cssHeight: 2133, maxPartHeight: DEFAULT_MAX_PART },
        { cssHeight: 2100, maxPartHeight: DEFAULT_MAX_PART }
      )
    ).toBe(false)
  })

  test('one pinned side is enough to ask the question', () => {
    expect(pinIsRedundant({ cssHeight: 2133, maxPartHeight: 16_000 }, { cssHeight: 2100 })).toBe(
      true
    )
  })

  test('ABSTAINS rather than guesses when a height is missing', () => {
    // Report-only, so a signal that guesses is worse than one that is silent.
    expect(pinIsRedundant({ maxPartHeight: 4000 }, { cssHeight: 2100 })).toBe(false)
    expect(pinIsRedundant({ cssHeight: 2133, maxPartHeight: 4000 }, {})).toBe(false)
  })

  test('a pin that hides a DPR disagreement stays needed', () => {
    // One side over the ceiling and one under: at the default they would be
    // DPR 1 against DPR 2, which the comparer refuses outright.
    expect(
      pinIsRedundant(
        { cssHeight: 9463, maxPartHeight: 10_000 },
        { cssHeight: 5321, maxPartHeight: 10_000 }
      )
    ).toBe(false)
  })
})
