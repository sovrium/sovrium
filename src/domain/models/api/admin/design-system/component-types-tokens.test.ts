/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { flatTokenRowSchema, flatTokensResponseSchema } from './component-types-tokens'

describe('flatTokenRowSchema', () => {
  test('accepts an inherited row', () => {
    expect(
      decodeSafe(flatTokenRowSchema)({
        path: 'color.background',
        value: 'oklch(1 0 0)',
        inherited: true,
        overridden: false,
        locked: false,
      }).success
    ).toBe(true)
  })

  test('keeps inherited and overridden as two independent axes', () => {
    // The page filters on one axis at a time — N inherited, M overridden — so a
    // single tri-state would carry the same information and lose the counters.
    const decoded = decodeSafe(flatTokenRowSchema)({
      path: 'color.primary',
      value: '#6b7f5e',
      inherited: false,
      overridden: true,
      locked: false,
    })
    expect(decoded.success).toBe(true)
    expect(decoded.success && decoded.data.overridden).toBe(true)
  })

  test('refuses a row with no path', () => {
    expect(
      decodeSafe(flatTokenRowSchema)({
        value: '#fff',
        inherited: true,
        overridden: false,
        locked: false,
      }).success
    ).toBe(false)
  })
})

describe('flatTokensResponseSchema', () => {
  test('uses the same rows envelope as the catalogue', () => {
    expect(decodeSafe(flatTokensResponseSchema)({ items: [], total: 0 }).success).toBe(true)
  })

  test('refuses an unknown envelope key', () => {
    expect(
      decodeSafe(flatTokensResponseSchema)({ items: [], total: 0, nextCursor: null }).success
    ).toBe(false)
  })
})
