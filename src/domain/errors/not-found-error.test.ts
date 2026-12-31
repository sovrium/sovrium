/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { NotFoundError } from './not-found-error'

describe('NotFoundError', () => {
  test('is an Error carrying its tag, name and message', () => {
    const error = new NotFoundError('record not found')

    expect(error).toBeInstanceOf(Error)
    expect(error._tag).toBe('NotFoundError')
    expect(error.name).toBe('NotFoundError')
    expect(error.message).toBe('record not found')
  })

  test('stores the record id the caller named', () => {
    const error = new NotFoundError('record not found', 'rec_42')

    expect(error.recordId).toBe('rec_42')
  })

  test('leaves recordId undefined when the caller named none', () => {
    const error = new NotFoundError('record not found')

    expect(error.recordId).toBeUndefined()
  })

  test('carries no cause, so a 404 can never surface SQL text', () => {
    const error = new NotFoundError('record not found', 'rec_42')

    expect(error.cause).toBeUndefined()
  })
})
