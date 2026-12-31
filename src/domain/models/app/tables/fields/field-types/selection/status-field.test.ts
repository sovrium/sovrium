/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { StatusFieldSchema } from './status-field'

describe('StatusFieldSchema', () => {
  describe('valid values', () => {
    test('should accept valid status field', () => {
      // Given: A valid input
      const field = {
        id: 1,
        name: 'status',
        type: 'status' as const,
        options: [{ value: 'todo', color: '#94A3B8' }],

        // When: The value is validated against the schema
        // Then: Validation succeeds and the value is accepted
      }

      const result = Schema.decodeSync(StatusFieldSchema)(field)
      expect(result).toEqual(field)
    })
  })

  describe('invalid values', () => {
    test('should reject a status field with no options', () => {
      // Given: A status field that declares no workflow states
      const field = { id: 1, name: 'status', type: 'status' }

      // When: The value is validated against the schema
      // Then: Validation fails, since `options` is required
      expect(() => Schema.decodeUnknownSync(StatusFieldSchema)(field)).toThrow()
    })
  })
})
