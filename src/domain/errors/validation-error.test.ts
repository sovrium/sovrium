/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ValidationError } from './validation-error'

describe('ValidationError', () => {
  test('is an Error carrying its tag, name and message', () => {
    const error = new ValidationError('invalid input')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('ValidationError')
    expect(error.name).toBe('ValidationError')
    expect(error.message).toBe('invalid input')
  })

  test('stores the per-record field details', () => {
    const details = [{ record: 0, field: 'email', error: 'is required' }] as const
    const error = new ValidationError('invalid input', details)

    expect(error.details).toEqual(details)
  })

  test('leaves details undefined when none were given', () => {
    const error = new ValidationError('invalid input')

    expect(error.details).toBeUndefined()
  })
})
