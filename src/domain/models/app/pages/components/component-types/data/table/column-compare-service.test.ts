/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UNCOMPARABLE_FIELD_TYPES, fieldTypeCompares } from './column-compare-service'

describe('fieldTypeCompares', () => {
  test('a field holding a value that compares sorts and filters', () => {
    for (const type of [
      'single-line-text',
      'integer',
      'decimal',
      'date',
      'datetime',
      'single-select',
      'multi-select',
      'checkbox',
      'user',
      'status',
      'rating',
      'currency',
      'percentage',
      'duration',
      'time',
    ]) {
      expect(fieldTypeCompares(type)).toBe(true)
    }
  })

  test('a field whose value has no order never sorts or filters', () => {
    for (const type of UNCOMPARABLE_FIELD_TYPES) {
      expect(fieldTypeCompares(type)).toBe(false)
    }
  })

  test('the uncomparable set is exactly the nine types the engine refuses to order', () => {
    expect([...UNCOMPARABLE_FIELD_TYPES].sort()).toEqual(
      [
        'array',
        'button',
        'geolocation',
        'json',
        'multiple-attachments',
        'rich-text',
        'sheet',
        'signature',
        'single-attachment',
      ].sort()
    )
  })

  test('a column whose field type is unknown (a system row key) compares', () => {
    expect(fieldTypeCompares(undefined)).toBe(true)
  })
})
