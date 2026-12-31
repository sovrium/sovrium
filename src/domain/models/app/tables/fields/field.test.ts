/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { FieldsSchema, isReadonlyComputedFieldType, READONLY_COMPUTED_FIELD_TYPES } from '.'

describe('FieldsSchema', () => {
  describe('valid values', () => {
    test('should accept array with at least one field', () => {
      // Given: An array with a single valid field
      const fields = [
        {
          id: 1,
          name: 'email',
          type: 'single-line-text',
        },
      ] as const

      // When: The fields array is validated against the schema
      const result = Schema.decodeSync(FieldsSchema)(fields)

      // Then: The fields array should be accepted
      expect(result).toEqual(fields)
    })

    test('should accept multiple fields', () => {
      // Given: An array with multiple valid fields
      const fields = [
        {
          id: 1,
          name: 'email',
          type: 'email',
        },
        {
          id: 2,
          name: 'name',
          type: 'single-line-text',
        },
      ] as const

      // When: The fields array is validated against the schema
      const result = Schema.decodeSync(FieldsSchema)(fields)

      // Then: The fields array should be accepted
      expect(result).toEqual(fields)
    })
  })

  describe('invalid values', () => {
    test('should reject empty array', () => {
      // Given: An empty fields array
      // When: The empty array is validated against the schema
      // Then: Validation should throw an error (at least one field required)
      expect(() => {
        Schema.decodeSync(FieldsSchema)([])
      }).toThrow()
    })

    test('should reject non-array value', () => {
      // Given: A single object instead of an array
      // When: The object is validated against the schema
      // Then: Validation should throw an error
      expect(() => {
        Schema.decodeUnknownSync(FieldsSchema)({
          id: 1,
          name: 'email',
          type: 'single-line-text',
        })
      }).toThrow()
    })

    test('should reject duplicate field IDs', () => {
      // Given: An array with duplicate field IDs
      const fields = [
        {
          id: 1,
          name: 'email',
          type: 'email',
        },
        {
          id: 1, // Duplicate ID
          name: 'name',
          type: 'single-line-text',
        },
      ] as const

      // When: The fields array is validated against the schema
      // Then: Validation should throw an error with message about unique IDs
      expect(() => {
        Schema.decodeSync(FieldsSchema)(fields)
      }).toThrow(/Field IDs must be unique within the table/)
    })
  })

  describe('isReadonlyComputedFieldType', () => {
    test.each(['formula', 'rollup', 'count', 'lookup', 'autonumber'])(
      'treats truly-computed field type %s as write-rejected',
      (type) => {
        expect(isReadonlyComputedFieldType(type)).toBe(true)
      }
    )

    test.each([
      'single-line-text',
      'long-text',
      'number',
      'email',
      'url',
      'single-select',
      'checkbox',
      'date',
      // Authorship / timestamp types are system-STAMPED, not write-rejected: a
      // user-supplied value is silently ignored/overridden (request returns 201),
      // so they must NOT be treated as readonly here (else direct writes 400 and
      // the "API ignores user-provided createdBy" contract breaks).
      'created-at',
      'updated-at',
      'created-by',
      'updated-by',
      'deleted-at',
      'deleted-by',
    ])('treats stamped/writable field type %s as NOT write-rejected', (type) => {
      expect(isReadonlyComputedFieldType(type)).toBe(false)
    })

    test('READONLY_COMPUTED_FIELD_TYPES backs the predicate', () => {
      for (const type of READONLY_COMPUTED_FIELD_TYPES) {
        expect(isReadonlyComputedFieldType(type)).toBe(true)
      }
    })

    test('an unknown field type is not readonly', () => {
      expect(isReadonlyComputedFieldType('not-a-real-type')).toBe(false)
    })
  })

  describe('type inference', () => {
    test('should infer correct TypeScript type', () => {
      // Given: A valid fields array with TypeScript type annotation
      const fields = [
        {
          id: 1,
          name: 'email',
          type: 'email' as const,
        },
      ] as Schema.Schema.Type<typeof FieldsSchema>

      // When: TypeScript type inference is applied
      // Then: The type should be correctly inferred
      expect(fields).toHaveLength(1)
    })
  })
})
