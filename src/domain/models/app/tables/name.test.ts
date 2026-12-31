/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { NameSchema } from './name'

describe('NameSchema', () => {
  describe('valid values', () => {
    test('should accept simple lowercase names', () => {
      // Given: Simple lowercase table names (non-reserved keywords)
      const validNames = ['person', 'product', 'invoice', 'customer']

      // When: Each name is validated against the schema
      // Then: All names should be accepted
      validNames.forEach((name) => {
        const result = Schema.decodeSync(NameSchema)(name)
        expect(result).toBe(name)
      })
    })

    test('should accept names with underscores', () => {
      // Given: Table names with underscores (snake_case)
      const validNames = ['person_profile', 'order_item', 'shipping_address', 'created_at']

      // When: Each name is validated against the schema
      // Then: All names should be accepted
      validNames.forEach((name) => {
        const result = Schema.decodeSync(NameSchema)(name)
        expect(result).toBe(name)
      })
    })

    test('should accept names with numbers', () => {
      // Given: Table names containing numbers
      const validNames = ['person123', 'product_v2', 'invoice2023', 'item_1']

      // When: Each name is validated against the schema
      // Then: All names should be accepted
      validNames.forEach((name) => {
        const result = Schema.decodeSync(NameSchema)(name)
        expect(result).toBe(name)
      })
    })

    test('should accept single character name', () => {
      // Given: A single character table name
      const name = 'a'

      // When: The name is validated against the schema
      const result = Schema.decodeSync(NameSchema)(name)

      // Then: The name should be accepted
      expect(result).toBe('a')
    })

    test('should accept maximum length name (63 characters)', () => {
      // Given: A table name at maximum length (63 characters)
      const maxLengthName = 'a' + '0'.repeat(62) // 63 characters total

      // When: The name is validated against the schema
      const result = Schema.decodeSync(NameSchema)(maxLengthName)

      // Then: The name should be accepted
      expect(result).toBe(maxLengthName)
    })

    test('should accept names with uppercase letters (user-friendly format)', () => {
      // Given: Table names with uppercase letters (will be sanitized to lowercase)
      const validNames = ['Person', 'Product', 'InvoiceItem']

      // When: Each name is validated against the schema
      // Then: All names should be accepted
      validNames.forEach((name) => {
        const result = Schema.decodeSync(NameSchema)(name)
        expect(result).toBe(name)
      })
    })

    test('should accept names with spaces (user-friendly format)', () => {
      // Given: Table names with spaces (will be sanitized to underscores)
      const validNames = ['person profile', 'invoice item', 'person name']

      // When: Each name is validated against the schema
      // Then: All names should be accepted
      validNames.forEach((name) => {
        const result = Schema.decodeSync(NameSchema)(name)
        expect(result).toBe(name)
      })
    })

    test('should accept names with hyphens (user-friendly format)', () => {
      // Given: Table names with hyphens (will be sanitized to underscores)
      const validNames = ['person-profile', 'invoice-item', 'shipping-address']

      // When: Each name is validated against the schema
      // Then: All names should be accepted
      validNames.forEach((name) => {
        const result = Schema.decodeSync(NameSchema)(name)
        expect(result).toBe(name)
      })
    })
  })

  describe('invalid values', () => {
    test('should reject empty string', () => {
      // Given: An empty string
      // When: The value is validated against the schema
      // Then: Validation should throw an error with message "This field is required"
      expect(() => {
        Schema.decodeSync(NameSchema)('')
      }).toThrow('This field is required')
    })

    test('should reject reserved SQL keywords', () => {
      // Given: Table names that are reserved SQL keywords
      const invalidNames = ['select', 'insert', 'delete', 'table', 'user']

      // When: Each name is validated against the schema
      // Then: All should throw validation errors
      invalidNames.forEach((name) => {
        expect(() => {
          Schema.decodeSync(NameSchema)(name)
        }).toThrow(/reserved|keyword/i)
      })
    })

    test('should reject names that sanitize to reserved keywords', () => {
      // Given: Table names that sanitize to reserved keywords (with uppercase/spaces/special chars)
      const invalidNames = ['SELECT', 'Insert', 'DELETE', 'User']

      // When: Each name is validated against the schema
      // Then: All should throw validation errors
      invalidNames.forEach((name) => {
        expect(() => {
          Schema.decodeSync(NameSchema)(name)
        }).toThrow(/reserved|keyword/i)
      })
    })

    test('should reject names exceeding 63 characters', () => {
      // Given: A table name exceeding 63 characters
      const tooLongName = 'a' + '0'.repeat(63) // 64 characters total

      // When: The name is validated against the schema
      // Then: Validation should throw an error with message "Maximum length is 63 characters"
      expect(() => {
        Schema.decodeSync(NameSchema)(tooLongName)
      }).toThrow('Maximum length is 63 characters')
    })

    test('should reject non-string values', () => {
      // Given: Non-string values (number, boolean, null, undefined, object, array)
      const invalidValues = [123, true, null, undefined, {}, []]

      // When: Each value is validated against the schema
      // Then: All should throw validation errors
      invalidValues.forEach((value) => {
        expect(() => {
          Schema.decodeUnknownSync(NameSchema)(value)
        }).toThrow()
      })
    })
  })

  describe('published JSON Schema', () => {
    test('carries the name rule as a pattern an editor can check', () => {
      // Given: the JSON Schema published for a table name
      const doc = JSON.stringify(Schema.toJsonSchemaDocument(NameSchema).schema)
      const pattern = new RegExp(
        (JSON.parse(doc.match(/"pattern":("[^"]*")/)?.[1] ?? '""') as string) || '(?!)'
      )

      // Then: its pattern accepts what decoding accepts and refuses what it refuses
      expect(pattern.test('Open Deals')).toBe(true)
      expect(pattern.test('client-notes')).toBe(true)
      expect(pattern.test('Open\tDeals')).toBe(false)
      expect(pattern.test('orders\n')).toBe(false)
      expect(pattern.test('Open\u00a0Deals')).toBe(false)
      expect(pattern.test('2024 sales')).toBe(false)
    })
  })
})
