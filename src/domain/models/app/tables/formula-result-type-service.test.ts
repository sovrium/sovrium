/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isNumericFormulaResult } from './formula-result-type-service'

describe('isNumericFormulaResult', () => {
  test('a numeric result type is a number, whatever its case', () => {
    for (const resultType of ['number', 'decimal', 'numeric', 'integer', 'int', 'INTEGER']) {
      expect(isNumericFormulaResult(resultType)).toBe(true)
    }
  })

  test('text, money, no result type and a non-string are not', () => {
    for (const resultType of ['text', 'currency', 'boolean', undefined, 3]) {
      expect(isNumericFormulaResult(resultType)).toBe(false)
    }
  })
})
