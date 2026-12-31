/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataTableSelectionSchema } from './selection'

describe('DataTableSelectionSchema', () => {
  test('should accept valid selection config', () => {
    const result = Schema.decodeSync(DataTableSelectionSchema)({
      mode: 'multiple',
      showCheckboxes: true,
    })
    expect(result.mode).toBe('multiple')
    expect(result.showCheckboxes).toBe(true)
  })

  test('should accept all mode values', () => {
    const decode = Schema.decodeUnknownSync(DataTableSelectionSchema)
    expect(decode({ mode: 'none' }).mode).toBe('none')
    expect(decode({ mode: 'single' }).mode).toBe('single')
    expect(decode({ mode: 'multiple' }).mode).toBe('multiple')
  })

  test('should reject invalid mode', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataTableSelectionSchema)({
        mode: 'all',
      })
    ).toThrow()
  })
})
