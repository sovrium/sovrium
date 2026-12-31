/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isCheckboxTicked, toCheckboxAnswer } from './form-checkbox-answer-service'

describe('toCheckboxAnswer', () => {
  test.each([['on'], ['true'], ['1'], ['TRUE'], [true], [1]])('reads %p as ticked', (value) => {
    expect(toCheckboxAnswer(value)).toBe(true)
  })

  test.each([['off'], ['false'], ['0'], [''], [false], [0], [null], [undefined]])(
    'reads %p as unticked',
    (value) => {
      expect(toCheckboxAnswer(value)).toBe(false)
    }
  )

  test('passes an unknown value through for the column to refuse', () => {
    expect(toCheckboxAnswer('maybe')).toBe('maybe')
  })
})

describe('isCheckboxTicked', () => {
  test('is true only for a ticked spelling', () => {
    expect(isCheckboxTicked('on')).toBe(true)
    expect(isCheckboxTicked('false')).toBe(false)
    expect(isCheckboxTicked(undefined)).toBe(false)
    expect(isCheckboxTicked('maybe')).toBe(false)
  })
})
