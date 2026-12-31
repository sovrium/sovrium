/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { list, num, txt } from './catalogue/formula-value'
import { callSteps, joinSteps, operandSteps } from './formula-sheet-charges'

const text = (units: number) => txt('a'.repeat(units))

describe('what a call costs before it runs', () => {
  test('a text examined costs one step per 32 code units', () => {
    expect(callSteps('LEN', 'text', [text(32_000)])).toBe(1000)
    expect(callSteps('UPPER', 'text', [text(33)])).toBe(2)
  })

  test('a list argument costs its text elements, not its numbers', () => {
    expect(callSteps('ARRAYJOIN', 'lists', [list([text(64), num(1), text(1)])])).toBe(3)
  })

  test('an aggregate skips the texts of a range, and a count looks at none', () => {
    expect(callSteps('SUM', 'number', [list([text(64), num(1)])])).toBe(0)
    expect(callSteps('ROUND', 'number', [text(64)])).toBe(2)
    expect(callSteps('COUNTA', 'number', [list([text(64)])])).toBe(0)
    expect(callSteps('ISBLANK', 'logical', [text(64)])).toBe(0)
  })

  test('sort counts ⌈log₂(n + 1)⌉ passes over its elements and texts', () => {
    const seven = list(Array.from({ length: 7 }, () => text(1)))
    expect(callSteps('sort', 'lists', [seven])).toBe(3 * (7 + 7))
    expect(callSteps('MEDIAN', 'number', [list([num(1), num(2), num(3)])])).toBe(2 * 3)
  })

  test('& counts both operands and its result; a comparison both texts', () => {
    expect(joinSteps(text(32), text(32))).toBe(1 + 1 + 2)
    expect(operandSteps(text(40), num(1))).toBe(2)
  })
})
