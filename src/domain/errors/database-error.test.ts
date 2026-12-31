/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DatabaseError } from './database-error'

describe('DatabaseError', () => {
  test('is an Error carrying its tag, name and message', () => {
    const error = new DatabaseError('session lost')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('DatabaseError')
    expect(error.name).toBe('DatabaseError')
    expect(error.message).toBe('session lost')
  })

  test('stores the wrapped driver cause', () => {
    const cause = new Error('Failed query: SELECT 1')
    const error = new DatabaseError('write failed', cause)

    expect(error.cause).toBe(cause)
  })

  test('stores the attributed column when the write path named one', () => {
    const error = new DatabaseError('write failed', undefined, 'email')

    expect(error.fieldName).toBe('email')
  })

  test('leaves cause and fieldName undefined when not attributed', () => {
    const error = new DatabaseError('operator fault')

    expect(error.cause).toBeUndefined()
    expect(error.fieldName).toBeUndefined()
  })
})
