/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isColumnFormat } from './column-format-validation'

describe('isColumnFormat', () => {
  test('recognises a declared value format', () => {
    expect(isColumnFormat('currency')).toBe(true)
    expect(isColumnFormat('relative-date')).toBe(true)
    expect(isColumnFormat('short-id')).toBe(true)
  })

  test('refuses presentation words, inherited keys and an absent format', () => {
    expect(isColumnFormat('badge')).toBe(false)
    expect(isColumnFormat('toString')).toBe(false)
    expect(isColumnFormat(undefined)).toBe(false)
  })
})
