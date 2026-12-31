/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ValidateRuleSchema } from './rules-validate'

const decode = Schema.decodeUnknownSync(ValidateRuleSchema)

const CHECK = {
  name: 'validated-needs-lines',
  kind: 'validate',
  if: { field: 'status', operator: 'eq', value: 'validated' },
  require: { field: 'line_count', operator: 'neq', value: 0 },
  message: 'A validated invoice needs at least one line.',
} as const

describe('ValidateRuleSchema', () => {
  test('accepts a precondition, a requirement and a message', () => {
    expect(decode(CHECK)).toEqual(CHECK)
  })

  test('accepts a validation with no precondition, on updates only', () => {
    const { if: _if, ...always } = CHECK
    expect(decode({ ...always, on: ['update'] })).toEqual({ ...always, on: ['update'] })
  })

  test('refuses a validation with no message', () => {
    const { message: _message, ...silent } = CHECK
    expect(() => decode(silent)).toThrow()
  })

  test('refuses a validation with no requirement', () => {
    const { require: _require, ...empty } = CHECK
    expect(() => decode(empty)).toThrow()
  })

  test('refuses an empty on list and an operation it cannot judge', () => {
    expect(() => decode({ ...CHECK, on: [] })).toThrow()
    expect(() => decode({ ...CHECK, on: ['delete'] })).toThrow()
  })
})
