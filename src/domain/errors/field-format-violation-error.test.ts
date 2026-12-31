/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FieldFormatViolationError,
  isFieldFormatViolationError,
} from './field-format-violation-error'

describe('FieldFormatViolationError', () => {
  const violations = [
    { field: 'source', message: "Invalid URL format for field 'source'", index: 1 },
    { field: 'contact', message: "Invalid email format for field 'contact'", index: 2 },
  ]

  test('carries its tag and every violation, the first one as its field and message', () => {
    const error = new FieldFormatViolationError(violations)
    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('FieldFormatViolationError')
    expect(error.name).toBe('FieldFormatViolationError')
    expect(error.field).toBe('source')
    expect(error.message).toBe("Invalid URL format for field 'source'")
    expect(error.violations).toEqual(violations)
    expect(error.cause).toBeUndefined()
  })

  test('is recognised by instance and by tag', () => {
    expect(isFieldFormatViolationError(new FieldFormatViolationError(violations))).toBe(true)
    expect(isFieldFormatViolationError({ _tag: 'FieldFormatViolationError' })).toBe(true)
    expect(isFieldFormatViolationError(new Error('x'))).toBe(false)
    expect(isFieldFormatViolationError(undefined)).toBe(false)
  })
})
