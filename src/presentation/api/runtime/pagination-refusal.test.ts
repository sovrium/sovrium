/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { paginationRefusal } from './pagination-refusal'

describe('paginationRefusal', () => {
  test('accepts an absent or empty value, and the edges of the range', () => {
    expect(paginationRefusal(undefined, undefined)).toBeUndefined()
    expect(paginationRefusal('', '')).toBeUndefined()
    expect(paginationRefusal('1', '0')).toBeUndefined()
    expect(paginationRefusal('100', '2')).toBeUndefined()
  })

  test('refuses a limit outside 1 to 100, or not a whole number, in one sentence', () => {
    for (const limit of ['0', '101', '2.5', '-5', 'abc'])
      expect(paginationRefusal(limit, undefined)).toBe(
        `Invalid limit: ${limit}. Must be an integer between 1 and 100.`
      )
  })

  test('refuses a negative or non-whole offset', () => {
    for (const offset of ['-1', '1.5', 'abc'])
      expect(paginationRefusal(undefined, offset)).toBe(
        `Invalid offset: ${offset}. Must be an integer of 0 or greater.`
      )
  })

  test('names the limit first when both are wrong', () => {
    expect(paginationRefusal('0', '-1')).toBe(
      'Invalid limit: 0. Must be an integer between 1 and 100.'
    )
  })
})
