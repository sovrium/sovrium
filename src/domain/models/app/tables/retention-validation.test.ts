/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRetention } from './retention-validation'

const fields = [
  { name: 'message', type: 'single-line-text' },
  { name: 'received_at', type: 'datetime' },
  { name: 'day', type: 'date' },
  { name: 'logged', type: 'created-at' },
]

describe('validateRetention', () => {
  test('accepts a table without retention or without a field', () => {
    expect(validateRetention({ fields })).toBeUndefined()
    expect(validateRetention({ fields, retention: {} })).toBeUndefined()
  })

  test('accepts date, datetime and creation-time fields', () => {
    for (const field of ['received_at', 'day', 'logged']) {
      expect(validateRetention({ fields, retention: { field } })).toBeUndefined()
    }
  })

  test('accepts the intrinsic created_at and updated_at columns', () => {
    expect(validateRetention({ fields, retention: { field: 'created_at' } })).toBeUndefined()
    expect(validateRetention({ fields, retention: { field: 'updated_at' } })).toBeUndefined()
  })

  test('refuses a field the table does not have', () => {
    const error = validateRetention({ fields, retention: { field: 'arrived_at' } })
    expect(error?.message).toContain('arrived_at')
    expect(error?.path).toEqual(['retention', 'field'])
  })

  test('refuses a field of another kind, naming the accepted kinds', () => {
    const error = validateRetention({ fields, retention: { field: 'message' } })
    expect(error?.message).toMatch(/message[\s\S]*datetime/)
  })

  test('judges a declared created_at by its declared kind', () => {
    const shadowing = [{ name: 'created_at', type: 'single-line-text' }]
    expect(
      validateRetention({ fields: shadowing, retention: { field: 'created_at' } })
    ).toBeDefined()
  })
})
