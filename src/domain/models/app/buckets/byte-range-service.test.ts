/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { contentRangeOf, parseByteRange, unsatisfiedContentRangeOf } from './byte-range-service'

describe('parseByteRange', () => {
  test('no header sends the whole file', () => {
    expect(parseByteRange(undefined, 100)).toEqual({ kind: 'whole' })
  })

  test('a closed range is read as written', () => {
    expect(parseByteRange('bytes=10-19', 100)).toEqual({ kind: 'range', start: 10, end: 19 })
  })

  test('an open-ended range runs to the last byte', () => {
    expect(parseByteRange('bytes=95-', 100)).toEqual({ kind: 'range', start: 95, end: 99 })
  })

  test('an end past the last byte is clamped', () => {
    expect(parseByteRange('bytes=90-500', 100)).toEqual({ kind: 'range', start: 90, end: 99 })
  })

  test('a suffix range is the last n bytes, or the whole file when it is shorter', () => {
    expect(parseByteRange('bytes=-10', 100)).toEqual({ kind: 'range', start: 90, end: 99 })
    expect(parseByteRange('bytes=-500', 100)).toEqual({ kind: 'range', start: 0, end: 99 })
  })

  test('a range starting at or past the end cannot be satisfied', () => {
    expect(parseByteRange('bytes=100-200', 100)).toEqual({ kind: 'unsatisfiable' })
    expect(parseByteRange('bytes=-0', 100)).toEqual({ kind: 'unsatisfiable' })
  })

  test('several ranges, another unit or a malformed header send the whole file', () => {
    for (const header of [
      'bytes=0-1,5-6',
      'items=0-1',
      'bytes=abc',
      'bytes=20-10',
      'bytes=-',
      'bytes=99999999999999999999-',
    ]) {
      expect(parseByteRange(header, 100)).toEqual({ kind: 'whole' })
    }
  })
})

describe('Content-Range values', () => {
  test('a satisfied range names its bytes and the size', () => {
    expect(contentRangeOf(1000, 1999, 10_000)).toBe('bytes 1000-1999/10000')
  })

  test('a 416 names only the size', () => {
    expect(unsatisfiedContentRangeOf(10_000)).toBe('bytes */10000')
  })
})
