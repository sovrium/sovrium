/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BusinessRuleViolationError,
  isBusinessRuleViolationError,
} from './business-rule-violation-error'

describe('BusinessRuleViolationError', () => {
  const violations = [
    { rule: 'invoice-frozen', field: 'number', message: 'The number is frozen.' },
    { rule: 'discount-scale', message: 'A discount is 0, 5 or 10.', index: 1, recordId: '7' },
  ]

  test('carries its tag, table and every violation, the first one as its message', () => {
    const error = new BusinessRuleViolationError('invoices', violations)
    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('BusinessRuleViolationError')
    expect(error.name).toBe('BusinessRuleViolationError')
    expect(error.tableName).toBe('invoices')
    expect(error.violations).toEqual(violations)
    expect(error.message).toBe('The number is frozen.')
    expect(error.cause).toBeUndefined()
  })

  test('is recognised by instance and by tag', () => {
    expect(isBusinessRuleViolationError(new BusinessRuleViolationError('t', violations))).toBe(true)
    expect(isBusinessRuleViolationError({ _tag: 'BusinessRuleViolationError' })).toBe(true)
    expect(isBusinessRuleViolationError(new Error('x'))).toBe(false)
    expect(isBusinessRuleViolationError(undefined)).toBe(false)
  })
})
