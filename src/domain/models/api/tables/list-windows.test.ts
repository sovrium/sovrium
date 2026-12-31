/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { dayFiguresSchema, groupTotalSchema } from './list-windows'

describe('dayFiguresSchema', () => {
  const decode = Schema.decodeUnknownSync(dayFiguresSchema)

  test('accepts each day with its count and the ids answered for it', () => {
    const days = [{ day: '2026-12-15', count: 40, ids: [1, 2, '3'] }]
    expect(decode(days)).toEqual(days)
  })

  test('refuses a negative count', () => {
    expect(() => decode([{ day: '2026-12-15', count: -1, ids: [] }])).toThrow()
  })

  test('refuses a non-finite id', () => {
    expect(() => decode([{ day: '2026-12-15', count: 1, ids: [Infinity] }])).toThrow()
  })
})

describe('groupTotalSchema', () => {
  test('refuses a negative total', () => {
    expect(() => Schema.decodeSync(groupTotalSchema)(-1)).toThrow()
  })
})
