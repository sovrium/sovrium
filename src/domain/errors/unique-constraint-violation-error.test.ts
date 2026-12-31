/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UniqueConstraintViolationError } from './unique-constraint-violation-error'

describe('UniqueConstraintViolationError', () => {
  test('is an Error carrying its tag, name and message', () => {
    const error = new UniqueConstraintViolationError('duplicate key')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('UniqueConstraintViolationError')
    expect(error.name).toBe('UniqueConstraintViolationError')
    expect(error.message).toBe('duplicate key')
  })

  test('stores the wrapped driver cause', () => {
    const cause = new Error('duplicate key value violates unique constraint')
    const error = new UniqueConstraintViolationError('duplicate key', cause)

    expect(error.cause).toBe(cause)
  })

  test('leaves cause undefined when none was given', () => {
    const error = new UniqueConstraintViolationError('duplicate key')

    expect(error.cause).toBeUndefined()
  })
})
