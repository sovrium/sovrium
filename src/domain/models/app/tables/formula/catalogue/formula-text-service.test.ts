/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  codePointCount,
  fitsTextCap,
  occurrencesOf,
  pointsBefore,
  reversedText,
  slicePoints,
  TEXT_CAP,
  textStepsOf,
  unitAfterPoints,
  unitOfLastPoints,
} from './formula-text-service'

const PAIR = String.fromCodePoint(0x1_f6_00)

describe('the measures of a text', () => {
  test('counts code points, a surrogate pair as one', () => {
    expect(codePointCount(`a${PAIR}b`)).toBe(3)
    expect(codePointCount('')).toBe(0)
  })

  test('finds the code unit of a code point from either end', () => {
    expect(unitAfterPoints(`${PAIR}ab`, 1)).toBe(2)
    expect(unitAfterPoints('ab', 10)).toBe(2)
    expect(unitOfLastPoints(`a${PAIR}`, 1)).toBe(1)
    expect(pointsBefore(`${PAIR}b`, 2)).toBe(1)
  })

  test('slices and reverses by code point', () => {
    expect(slicePoints(`${PAIR}abc`, 1, 2)).toBe('ab')
    expect(reversedText(`a${PAIR}b`)).toBe(`b${PAIR}a`)
  })

  test('counts non-overlapping occurrences', () => {
    expect(occurrencesOf('aaaa', 'aa')).toBe(2)
    expect(occurrencesOf('abc', '')).toBe(0)
  })

  test('judges the cap on the length alone past twice the cap in code units', () => {
    expect(fitsTextCap('a'.repeat(TEXT_CAP))).toBe(true)
    expect(fitsTextCap('a'.repeat(TEXT_CAP + 1))).toBe(false)
    expect(fitsTextCap(PAIR.repeat(TEXT_CAP))).toBe(true)
    // A stand-in whose characters cannot be read: past twice the cap, only its length is.
    const unreadable = {
      length: 1_000_000,
      charCodeAt: () => {
        throw new Error('a character was read')
      },
    } as unknown as string
    expect(fitsTextCap(unreadable)).toBe(false)
  })

  test('charges one step per 32 code units', () => {
    expect(textStepsOf(0)).toBe(0)
    expect(textStepsOf(32)).toBe(1)
    expect(textStepsOf(33)).toBe(2)
  })
})
