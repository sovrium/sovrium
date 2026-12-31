/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  FieldFormatError,
  FieldPermissionError,
  FieldStorageError,
  FieldValidationError,
} from './field-rule-error'

describe('field rule errors', () => {
  test('each carries its tag, its message and the first offending field', () => {
    const refused = new FieldValidationError({ message: 'Required', field: 'title' })
    expect(refused._tag).toBe('FieldValidationError')
    expect(refused.message).toBe('Required')
    expect(refused.field).toBe('title')
    expect(refused).toBeInstanceOf(Error)
    expect(new FieldPermissionError({ message: 'no' })._tag).toBe('FieldPermissionError')
    expect(new FieldFormatError({ message: 'bad', field: 'email' })._tag).toBe('FieldFormatError')
  })

  test('a refusal keeps every offender in declaration order', () => {
    const errors = [
      { field: 'a', message: 'A' },
      { field: 'b', message: 'B' },
    ]
    expect(new FieldFormatError({ message: 'A', field: 'a', errors }).errors).toEqual(errors)
  })

  test('is caught by its tag', async () => {
    const answered = await Effect.runPromise(
      Effect.fail(new FieldValidationError({ message: 'x' })).pipe(
        Effect.catchTag('FieldValidationError', (error) => Effect.succeed(error.message))
      )
    )
    expect(answered).toBe('x')
  })

  test('a storage failure keeps its cause on the server and out of its serialized form', () => {
    const cause = new Error('s3://bucket/key: AccessDenied')
    const failure = new FieldStorageError({ message: 'Storage unavailable', field: 'doc', cause })
    expect(failure.cause).toBe(cause)
    expect(JSON.stringify(failure)).not.toContain('AccessDenied')
    expect(JSON.stringify(failure)).toContain('Storage unavailable')
  })
})
