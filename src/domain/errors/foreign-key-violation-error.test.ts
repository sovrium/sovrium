/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ForeignKeyViolationError } from './foreign-key-violation-error'

describe('ForeignKeyViolationError', () => {
  test('is an Error carrying its tag, name and message', () => {
    const error = new ForeignKeyViolationError('fk violation')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('ForeignKeyViolationError')
    expect(error.name).toBe('ForeignKeyViolationError')
    expect(error.message).toBe('fk violation')
  })

  test('takes fieldName before cause, so the API can name the column', () => {
    const cause = new Error('violates foreign key constraint')
    const error = new ForeignKeyViolationError('fk violation', 'owner', cause)

    expect(error.fieldName).toBe('owner')
    expect(error.cause).toBe(cause)
  })

  test('leaves fieldName and cause undefined when neither was given', () => {
    const error = new ForeignKeyViolationError('fk violation')

    expect(error.fieldName).toBeUndefined()
    expect(error.cause).toBeUndefined()
  })
})
