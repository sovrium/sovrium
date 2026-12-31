/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORMULA_LIMITS, READER_NESTING_GUARD } from './formula-limits'

describe('FORMULA_LIMITS', () => {
  test('holds the ceilings the language rules', () => {
    expect(FORMULA_LIMITS.textCharacters).toBe(8192)
    expect(FORMULA_LIMITS.depth).toBe(64)
    expect(FORMULA_LIMITS.fieldsRead).toBe(100)
    expect(FORMULA_LIMITS.textResultCharacters).toBe(32_768)
    expect(FORMULA_LIMITS.listElements).toBe(100_000)
    expect(FORMULA_LIMITS.patternCharacters).toBe(256)
  })

  test('bounds the reader far above the depth ceiling', () => {
    expect(READER_NESTING_GUARD).toBeGreaterThan(FORMULA_LIMITS.depth * 10)
  })
})
