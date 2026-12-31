/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { causeChainOf, isAbandonedS3Request, S3TimeoutError } from './s3-timeout-error'

const timeout = () =>
  new S3TimeoutError({ operation: 'upload', timeoutMs: 120_000, message: 'S3 upload abandoned' })

describe('isAbandonedS3Request', () => {
  test('a deadline that gave up is abandoned, at the top or down the cause chain', () => {
    expect(isAbandonedS3Request(timeout())).toBe(true)
    expect(isAbandonedS3Request({ cause: { cause: timeout() } })).toBe(true)
  })

  test("a fetch deadline's abort is abandoned", () => {
    expect(isAbandonedS3Request(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe(
      true
    )
    expect(isAbandonedS3Request(Object.assign(new Error('late'), { name: 'TimeoutError' }))).toBe(
      true
    )
  })

  test("the store's own rejection, or nothing at all, is not", () => {
    expect(isAbandonedS3Request(Object.assign(new Error('denied'), { code: 'AccessDenied' }))).toBe(
      false
    )
    expect(isAbandonedS3Request(undefined)).toBe(false)
    expect(isAbandonedS3Request('timeout')).toBe(false)
  })
})

describe('causeChainOf', () => {
  test('follows the cause chain at most five deep', () => {
    const deep = [1, 2, 3, 4, 5, 6].reduce<object>((cause, depth) => ({ depth, cause }), {
      depth: 0,
    })
    expect(causeChainOf(deep)).toHaveLength(5)
    expect(causeChainOf(null)).toEqual([])
  })
})
