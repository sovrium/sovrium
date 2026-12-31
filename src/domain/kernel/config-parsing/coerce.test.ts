/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { coercedBoolean, coercedNumber } from './coerce'

/**
 * The tables below are the query-string coercion contract of this API, the one
 * every existing client is written against.
 */
const decode = <A>(schema: Schema.Codec<A, unknown, never, never>, value: unknown) => {
  const result = Schema.decodeUnknownResult(schema)(value)
  return Result.isSuccess(result)
    ? { success: true as const, data: result.success }
    : { success: false as const, data: undefined }
}

describe('coercedNumber', () => {
  test.each([
    ['42', true, 42],
    [42, true, 42],
    ['3.5', true, 3.5],
    ['', true, 0],
    ['x', false, undefined],

    [null, true, 0],
    [true, true, 1],
  ] as const)('%p -> success=%p value=%p', (input, success, value) => {
    const actual = decode(coercedNumber, input)
    expect(actual.success).toBe(success)
    if (success) expect(actual.data).toBe(value)
  })
})

describe('coercedBoolean', () => {
  test.each([
    ['true', true],
    ['1', true],
    ['0', true],
    ['', false],
    [true, true],
    [false, false],
    [0, false],
    [1, true],
  ] as const)('%p -> %p', (input, value) => {
    const actual = decode(coercedBoolean, input)
    expect(actual.success).toBe(true)
    expect(actual.data).toBe(value)
  })

  test('the documented footgun is preserved: the string "false" is TRUE', () => {
    // Every non-empty string is truthy, so `?include_deleted=false` READS AS
    // TRUE. Asserted on its own rather than left in the table above, because a
    // well-meaning "fix" would change the API's query contract.
    expect(decode(coercedBoolean, 'false').data).toBe(true)
  })
})
