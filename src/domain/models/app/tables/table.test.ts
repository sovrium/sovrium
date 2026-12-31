/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { TablesSchema, TableSchema, type Tables, type Table } from './table'

describe('TableSchema', () => {
  describe('Valid Tables', () => {
    test('should accept minimal table with required fields only', () => {
      // GIVEN: A minimal table with id, name, and fields
      const table = {
        id: 1,
        name: 'users',
        fields: [
          {
            id: 1,
            name: 'email',
            type: 'email' as const,
          },
        ],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted
      expect(result.id).toBe(1)
      expect(result.name).toBe('users')
      expect(result.fields.length).toBe(1)
      expect(result.fields[0]!.type).toBe('email')
    })

    test('should accept table with multiple fields', () => {
      // GIVEN: A table with multiple fields
      const table = {
        id: 2,
        name: 'products',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'price',
            type: 'currency' as const,
            required: true,
            currency: 'USD',
          },
          { id: 3, name: 'description', type: 'long-text' as const, required: false },
        ],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted with all fields
      expect(result.fields.length).toBe(3)
      expect(result.fields[0]!.name).toBe('title')
      // Type assertion needed for discriminated union property access
      expect((result.fields[1] as { currency?: string })!.currency).toBe('USD')
      expect(result.fields[2]!.required).toBe(false)
    })

    test('should accept table with primary key', () => {
      // GIVEN: A table with a primary key definition
      const table = {
        id: 3,
        name: 'orders',
        fields: [
          { id: 1, name: 'order_id', type: 'integer' as const },
          { id: 2, name: 'customer', type: 'single-line-text' as const },
        ],
        primaryKey: {
          type: 'simple' as const,
          field: 'order_id',
        },
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted with primary key
      expect(result.primaryKey).toBeDefined()
      expect(result.primaryKey?.type).toBe('simple')
    })

    test('should accept table with a named unique rule', () => {
      // GIVEN: A table with a named unique rule
      const table = {
        id: 5,
        name: 'posts',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'created_at', type: 'date' as const },
        ],
        unique: [{ fields: ['title', 'created_at'], name: 'uq_posts_title_created_at' }],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted with its unique rule
      expect(result.unique).toBeDefined()
      expect(result.unique?.length).toBe(1)
      expect(result.unique?.[0]!.name).toBe('uq_posts_title_created_at')
    })

    test('should accept table with all optional properties', () => {
      // GIVEN: A table with all optional properties defined
      const table = {
        id: 6,
        name: 'complete_table',
        fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        primaryKey: {
          type: 'simple' as const,
          field: 'field1',
        },
        unique: [{ fields: ['field1'] }],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted with all properties
      expect(result.primaryKey).toBeDefined()
      expect(result.unique).toBeDefined()
    })
  })

  describe('Invalid Tables - Missing Required Fields', () => {
    test('should accept table without id (id is optional and auto-generated)', () => {
      // GIVEN: A table missing the id field
      const table = {
        name: 'users',
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted (id is optional)
      expect(result.name).toBe('users')
      expect(result.id).toBeUndefined() // ID is optional at table level, auto-generated at tables array level
    })

    test('should reject table without name', () => {
      // GIVEN: A table missing the name field
      const table = {
        id: 1,
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject table without fields', () => {
      // GIVEN: A table missing the fields array
      const table = {
        id: 1,
        name: 'users',
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject table with empty fields array', () => {
      // GIVEN: A table with an empty fields array
      const table = {
        id: 1,
        name: 'users',
        fields: [],
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeSync(TableSchema)(table)
      }).toThrow()
    })
  })

  describe('Invalid Tables - Invalid Field Types', () => {
    test('should accept table with string id (UUID or simple string)', () => {
      // GIVEN: A table with a string id (UUID format)
      const table = {
        id: '550e8400-e29b-41d4-a716-446655440000',
        name: 'users',
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted (string IDs are valid for UUIDs)
      expect(result.id).toBe('550e8400-e29b-41d4-a716-446655440000')
    })

    test('should reject table with invalid name type', () => {
      // GIVEN: A table with a number name instead of string
      const table = {
        id: 1,
        name: 123,
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject table with non-array fields', () => {
      // GIVEN: A table with fields as an object instead of array
      const table = {
        id: 1,
        name: 'users',
        fields: { id: 1, name: 'email', type: 'email' },
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject table with invalid field in fields array', () => {
      // GIVEN: A table with an invalid field (missing required properties)
      const table = {
        id: 1,
        name: 'users',
        fields: [
          { id: 1, name: 'email' }, // missing 'type'
        ],
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })
  })

  describe('Invalid Tables - Invalid Optional Properties', () => {
    test('should reject table with invalid primaryKey structure', () => {
      // GIVEN: A table with an invalid primary key
      const table = {
        id: 1,
        name: 'users',
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
        primaryKey: 'invalid',
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject table with invalid unique type', () => {
      // GIVEN: A table with unique as string instead of array
      const table = {
        id: 1,
        name: 'users',
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
        unique: 'invalid',
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })
  })

  describe('Invalid Tables - Null and Undefined Values', () => {
    test('should reject null table', () => {
      // GIVEN: A null value
      const table = null

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject undefined table', () => {
      // GIVEN: An undefined value
      const table = undefined

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject table with null id', () => {
      // GIVEN: A table with null id
      const table = {
        id: null,
        name: 'users',
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject table with null name', () => {
      // GIVEN: A table with null name
      const table = {
        id: 1,
        name: null,
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })

    test('should reject table with null fields', () => {
      // GIVEN: A table with null fields
      const table = {
        id: 1,
        name: 'users',
        fields: null,
      }

      // WHEN/THEN: The table validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TableSchema)(table)
      }).toThrow()
    })
  })

  describe('Type Inference', () => {
    test('should infer Table type correctly', () => {
      // GIVEN: A valid table
      const table = {
        id: 1,
        name: 'users',
        fields: [
          {
            id: 1,
            name: 'email',
            type: 'email' as const,
          },
        ],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: TypeScript should infer the correct type
      const typedResult: Table = result
      expect(typedResult.id).toBe(1)
      expect(typedResult.name).toBe('users')
    })

    test('should allow optional properties to be undefined in type', () => {
      // GIVEN: A table without optional properties
      const table = {
        id: 1,
        name: 'users',
        fields: [
          {
            id: 1,
            name: 'email',
            type: 'email' as const,
          },
        ],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: Optional properties should be undefined
      expect(result.primaryKey).toBeUndefined()
      expect(result.unique).toBeUndefined()
    })
  })

  describe('Custom Roles Validation', () => {
    test('should accept permissions with custom roles', () => {
      // GIVEN: A table with permissions referencing a custom role (beyond the default 3)
      const table = {
        id: 1,
        name: 'documents',
        fields: [
          { id: 1, name: 'id', type: 'integer' as const, required: true },
          { id: 2, name: 'title', type: 'single-line-text' as const },
        ],
        primaryKey: { type: 'composite' as const, fields: ['id'] },
        permissions: {
          read: ['super_admin'] as string[], // Custom role (not in default admin/member/viewer)
        },
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should accept custom roles beyond the default 3
      expect(result.permissions?.read).toBeDefined()
      expect(Array.isArray(result.permissions?.read)).toBe(true)
      if (Array.isArray(result.permissions?.read)) {
        expect(result.permissions.read).toContain('super_admin')
      }
    })

    test('should accept permissions with valid roles', () => {
      // GIVEN: A table with permissions using valid roles
      const validRoles = ['admin', 'member', 'viewer'] as const

      validRoles.forEach((role) => {
        const table = {
          id: 1,
          name: 'documents',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            { id: 2, name: 'title', type: 'single-line-text' as const },
          ],
          primaryKey: { type: 'composite' as const, fields: ['id'] },
          permissions: {
            read: [role] as string[],
          },
        }

        // WHEN: The table is validated against the schema
        const result = Schema.decodeSync(TableSchema)(table)

        // THEN: The table should be accepted for all valid roles
        expect(result.permissions?.read).toBeDefined()
        expect(Array.isArray(result.permissions?.read)).toBe(true)
        if (Array.isArray(result.permissions?.read)) {
          expect(result.permissions.read).toContain(role)
        }
      })
    })

    test('should accept field permissions with custom roles', () => {
      // GIVEN: A table with field permissions referencing a custom role
      const table = {
        id: 1,
        name: 'users',
        fields: [
          { id: 1, name: 'id', type: 'integer' as const, required: true },
          { id: 2, name: 'name', type: 'single-line-text' as const },
          { id: 3, name: 'salary', type: 'decimal' as const },
        ],
        permissions: {
          fields: [
            {
              field: 'salary',
              read: ['finance_admin'] as string[], // Custom role!
            },
          ],
        },
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should accept custom roles in field permissions
      expect(result.permissions?.fields).toBeDefined()
      expect(result.permissions?.fields?.[0]?.read).toBeDefined()
      expect(Array.isArray(result.permissions?.fields?.[0]?.read)).toBe(true)
      if (Array.isArray(result.permissions?.fields?.[0]?.read)) {
        expect(result.permissions.fields![0]!.read).toContain('finance_admin')
      }
    })
  })

  describe('Edge Cases', () => {
    test('should accept table with very large number of fields', () => {
      // GIVEN: A table with many fields
      const fields = Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        name: `field_${i + 1}`,
        type: 'single-line-text' as const,
      }))

      const table = {
        id: 1,
        name: 'large_table',
        fields,
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted
      expect(result.fields.length).toBe(100)
    })

    test('should accept table with various field types', () => {
      // GIVEN: A table with multiple different field types
      const table = {
        id: 1,
        name: 'mixed_fields',
        fields: [
          { id: 1, name: 'text', type: 'single-line-text' as const },
          { id: 2, name: 'email', type: 'email' as const },
          { id: 3, name: 'url', type: 'url' as const },
          { id: 4, name: 'number', type: 'integer' as const },
          { id: 5, name: 'decimal', type: 'decimal' as const },
          { id: 6, name: 'currency', type: 'currency' as const, currency: 'EUR' },
          { id: 7, name: 'percent', type: 'percentage' as const },
          { id: 8, name: 'date', type: 'date' as const },
          { id: 9, name: 'checkbox', type: 'checkbox' as const },
        ],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted with all field types
      expect(result.fields.length).toBe(9)
      expect(result.fields[5]!.type).toBe('currency')
    })

    test('should accept table with complex primary key (composite)', () => {
      // GIVEN: A table with a composite primary key
      const table = {
        id: 1,
        name: 'composite_pk',
        fields: [
          { id: 1, name: 'col1', type: 'integer' as const },
          { id: 2, name: 'col2', type: 'integer' as const },
        ],
        primaryKey: {
          type: 'composite' as const,
          fields: ['col1', 'col2'],
        },
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted
      expect(result.primaryKey?.type).toBe('composite')
    })

    test('should accept table with multiple unique constraints', () => {
      // GIVEN: A table with multiple unique rules
      const table = {
        id: 1,
        name: 'complex_constraints',
        fields: [
          { id: 1, name: 'email', type: 'email' as const },
          { id: 2, name: 'username', type: 'single-line-text' as const },
          { id: 3, name: 'created_at', type: 'date' as const },
        ],
        unique: [
          { fields: ['email'] },
          { fields: ['username'], name: 'uq_username' },
          { fields: ['email', 'username'], name: 'uq_email_username' },
        ],
      }

      // WHEN: The table is validated against the schema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The table should be accepted with all its unique rules
      expect(result.unique?.length).toBe(3)
    })

    test('should reject two unique rules of one table under the same name', () => {
      // GIVEN: Two unique rules giving the same index name
      const table = {
        id: 1,
        name: 'users',
        fields: [
          { id: 1, name: 'email', type: 'email' as const },
          { id: 2, name: 'phone', type: 'single-line-text' as const },
        ],
        unique: [
          { fields: ['email'], name: 'uq_users_contact' },
          { fields: ['phone'], name: 'uq_users_contact' },
        ],
      }

      // WHEN/THEN: The table is refused, naming the name
      expect(() => Schema.decodeSync(TableSchema)(table)).toThrow(/uq_users_contact/)
    })
  })
})

describe('TablesSchema', () => {
  describe('Valid Tables Collections', () => {
    test('should accept empty array of tables', () => {
      // GIVEN: An empty array of tables
      const tables: readonly unknown[] = []

      // WHEN: The tables array is validated against the schema
      // THEN: Should accept empty array (allows testing 404 responses for non-existent tables)
      const result = Schema.decodeUnknownSync(TablesSchema)(tables)
      expect(result).toEqual([])
    })

    test('should accept array with single table', () => {
      // GIVEN: An array containing one table
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [
            {
              id: 1,
              name: 'email',
              type: 'email' as const,
              required: true,
            },
          ],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: The array should be accepted with one table
      expect(result.length).toBe(1)
      expect(result[0]!.name).toBe('users')
      expect(result[0]!.fields.length).toBe(1)
    })

    test('should accept array with multiple tables', () => {
      // GIVEN: An array containing multiple tables
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [
            { id: 1, name: 'email', type: 'email' as const },
            { id: 2, name: 'name', type: 'single-line-text' as const },
          ],
        },
        {
          id: 2,
          name: 'products',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' as const },
            { id: 2, name: 'price', type: 'currency' as const, currency: 'USD' },
          ],
        },
        {
          id: 3,
          name: 'orders',
          fields: [
            { id: 1, name: 'order_id', type: 'integer' as const },
            { id: 2, name: 'total', type: 'currency' as const, currency: 'EUR' },
          ],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: The array should be accepted with all tables
      expect(result.length).toBe(3)
      expect(result[0]!.name).toBe('users')
      expect(result[1]!.name).toBe('products')
      expect(result[2]!.name).toBe('orders')
    })

    test('should accept tables with different optional properties', () => {
      // GIVEN: Tables with varying optional properties
      const tables = [
        {
          id: 1,
          name: 'minimal',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        },
        {
          id: 2,
          name: 'with_primary_key',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
          primaryKey: { type: 'simple' as const, field: 'field1' },
        },
        {
          id: 3,
          name: 'with_unique',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
          unique: [{ fields: ['field1'] }],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: All tables should be accepted with their respective properties
      expect(result.length).toBe(3)
      expect(result[0]!.primaryKey).toBeUndefined()
      expect(result[1]!.primaryKey).toBeDefined()
      expect(result[2]!.unique).toBeDefined()
    })

    test('should accept tables with complex field configurations', () => {
      // GIVEN: Tables with various field types and configurations
      const tables = [
        {
          id: 1,
          name: 'text_fields',
          fields: [
            { id: 1, name: 'short', type: 'single-line-text' as const },
            { id: 2, name: 'long', type: 'long-text' as const },
            { id: 3, name: 'phone', type: 'phone-number' as const },
          ],
        },
        {
          id: 2,
          name: 'number_fields',
          fields: [
            { id: 1, name: 'integer', type: 'integer' as const },
            { id: 2, name: 'decimal', type: 'decimal' as const, precision: 2 },
            {
              id: 3,
              name: 'currency',
              type: 'currency' as const,
              currency: 'USD',
              precision: 2,
            },
            { id: 4, name: 'percentage', type: 'percentage' as const, precision: 1 },
          ],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: All tables should be accepted with correct field types
      expect(result.length).toBe(2)
      expect(result[0]!.fields.length).toBe(3)
      expect(result[1]!.fields.length).toBe(4)
      expect(result[1]!.fields[2]!.type).toBe('currency')
    })
  })

  describe('Invalid Tables Collections - Wrong Type', () => {
    test('should reject non-array value', () => {
      // GIVEN: An object instead of an array
      const tables = {
        id: 1,
        name: 'users',
        fields: [],
      }

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject string value', () => {
      // GIVEN: A string instead of an array
      const tables = 'not an array'

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject number value', () => {
      // GIVEN: A number instead of an array
      const tables = 123

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject null value', () => {
      // GIVEN: A null value
      const tables = null

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject undefined value', () => {
      // GIVEN: An undefined value
      const tables = undefined

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })
  })

  describe('Invalid Tables Collections - Invalid Table Items', () => {
    test('should accept array containing table without id (auto-generated)', () => {
      // GIVEN: An array with a table missing id field
      const tables = [
        {
          name: 'users',
          fields: [{ id: 1, name: 'email', type: 'email' as const }],
        },
      ]

      // WHEN: The validation is performed
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: The validation should succeed and auto-generate ID
      expect(result[0]!.name).toBe('users')
      expect(result[0]!.id).toBe(1) // Auto-generated ID starts at 1
    })

    test('should reject array containing invalid table (missing name)', () => {
      // GIVEN: An array with a table missing required name field
      const tables = [
        {
          id: 1,
          fields: [{ id: 1, name: 'email', type: 'email' as const }],
        },
      ]

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject array containing invalid table (missing fields)', () => {
      // GIVEN: An array with a table missing required fields array
      const tables = [
        {
          id: 1,
          name: 'users',
        },
      ]

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject array containing table with empty fields array', () => {
      // GIVEN: An array with a table with empty fields
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [],
        },
      ]

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject array containing non-table primitive values', () => {
      // GIVEN: An array containing primitive values instead of tables
      const tables = [1, 'two', true, null]

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject array with mix of valid and invalid tables', () => {
      // GIVEN: An array with one valid and one invalid table
      const tables = [
        {
          id: 1,
          name: 'valid_table',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        },
        {
          id: 2,
          name: 'invalid_table',
          // Missing fields array
        },
      ]

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject array containing table with invalid field', () => {
      // GIVEN: An array with a table containing an invalid field
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [
            { id: 1, name: 'email' }, // missing 'type'
          ],
        },
      ]

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeUnknownSync(TablesSchema)(tables)
      }).toThrow()
    })

    test('should reject tables with duplicate IDs', () => {
      // GIVEN: Tables array with duplicate table IDs
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [{ id: 1, name: 'email', type: 'email' as const }],
        },
        {
          id: 1, // Duplicate ID
          name: 'products',
          fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
        },
      ]

      // WHEN: Schema validation is performed
      // THEN: Validation should fail with uniqueness error
      expect(() => {
        Schema.decodeSync(TablesSchema)(tables)
      }).toThrow(/unique/i)
    })

    test('should accept tables with unique IDs', () => {
      // GIVEN: Tables array with unique IDs
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [{ id: 1, name: 'email', type: 'email' as const }],
        },
        {
          id: 2,
          name: 'products',
          fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
        },
      ]

      // WHEN: Schema validation is performed
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: Both tables should be accepted
      expect(result.length).toBe(2)
      expect(result[0]!.id).toBe(1)
      expect(result[1]!.id).toBe(2)
    })
  })

  describe('Type Inference', () => {
    test('should infer Tables type correctly', () => {
      // GIVEN: A valid tables array
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [
            {
              id: 1,
              name: 'email',
              type: 'email' as const,
            },
          ],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: TypeScript should infer the correct type
      const typedResult: Tables = result
      expect(typedResult.length).toBe(1)
      expect(typedResult[0]!.name).toBe('users')
    })

    test('should accept empty array correctly', () => {
      // GIVEN: An empty tables array
      const tables: readonly unknown[] = []

      // WHEN: The tables array is validated against the schema
      // THEN: Should accept empty array (allows testing 404 responses for non-existent tables)
      const result = Schema.decodeUnknownSync(TablesSchema)(tables)
      expect(result).toEqual([])
    })

    test('should infer individual table types correctly', () => {
      // GIVEN: A tables array
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [{ id: 1, name: 'email', type: 'email' as const }],
        },
        {
          id: 2,
          name: 'products',
          fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: Each item should be a valid Table type
      const firstTable: Table = result[0]!
      const secondTable: Table = result[1]!
      expect(firstTable.name).toBe('users')
      expect(secondTable.name).toBe('products')
    })
  })

  describe('Re-exported Types', () => {
    test('should re-export Table type from table/index', () => {
      // GIVEN: A valid table
      const table = {
        id: 1,
        name: 'users',
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
      }

      // WHEN: The table is validated against TableSchema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The result should match the re-exported Table type
      const typedResult: Table = result
      expect(typedResult.id).toBe(1)
    })

    test('should re-export TableSchema from table/index', () => {
      // GIVEN: A valid table
      const table = {
        id: 1,
        name: 'users',
        fields: [{ id: 1, name: 'email', type: 'email' as const }],
      }

      // WHEN: The table is validated against re-exported TableSchema
      const result = Schema.decodeSync(TableSchema)(table)

      // THEN: The validation should work correctly
      expect(result.name).toBe('users')
    })
  })

  describe('Circular Relationship Dependencies', () => {
    test('should reject tables with direct circular relationship where every link is required (A -> B -> A)', () => {
      // GIVEN: Two tables with circular relationship dependencies
      const tables = [
        {
          id: 1,
          name: 'table_a',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            {
              id: 2,
              name: 'table_b_ref',
              type: 'relationship' as const,
              relatedTable: 'table_b',
              relationType: 'many-to-one' as const,
              required: true,
            },
          ],
        },
        {
          id: 2,
          name: 'table_b',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            {
              id: 2,
              name: 'table_a_ref',
              type: 'relationship' as const,
              relatedTable: 'table_a',
              relationType: 'many-to-one' as const,
              required: true,
            },
          ],
        },
      ]

      // WHEN/THEN: Schema validation should fail with circular dependency error
      expect(() => {
        Schema.decodeSync(TablesSchema)(tables)
      }).toThrow(/circular.*dependency|dependency.*cycle|cannot resolve.*order/i)
    })

    test('should reject tables with indirect circular relationship where every link is required (A -> B -> C -> A)', () => {
      // GIVEN: Three tables with indirect circular relationship
      const tables = [
        {
          id: 1,
          name: 'table_a',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            {
              id: 2,
              name: 'table_b_ref',
              type: 'relationship' as const,
              relatedTable: 'table_b',
              relationType: 'many-to-one' as const,
              required: true,
            },
          ],
        },
        {
          id: 2,
          name: 'table_b',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            {
              id: 2,
              name: 'table_c_ref',
              type: 'relationship' as const,
              relatedTable: 'table_c',
              relationType: 'many-to-one' as const,
              required: true,
            },
          ],
        },
        {
          id: 3,
          name: 'table_c',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            {
              id: 2,
              name: 'table_a_ref',
              type: 'relationship' as const,
              relatedTable: 'table_a',
              relationType: 'many-to-one' as const,
              required: true,
            },
          ],
        },
      ]

      // WHEN/THEN: Schema validation should fail with circular dependency error
      expect(() => {
        Schema.decodeSync(TablesSchema)(tables)
      }).toThrow(/circular.*dependency|dependency.*cycle|cannot resolve.*order/i)
    })

    test('should accept a circular relationship whose links set no required key (missing = optional)', () => {
      // GIVEN: Two tables linking each other, neither link saying whether it is required
      const tables = [
        {
          id: 1,
          name: 'table_a',
          fields: [
            {
              id: 2,
              name: 'table_b_ref',
              type: 'relationship' as const,
              relatedTable: 'table_b',
              relationType: 'many-to-one' as const,
            },
          ],
        },
        {
          id: 2,
          name: 'table_b',
          fields: [
            {
              id: 2,
              name: 'table_a_ref',
              type: 'relationship' as const,
              relatedTable: 'table_a',
              relationType: 'many-to-one' as const,
            },
          ],
        },
      ]

      // WHEN/THEN: The loop is accepted, since both foreign-key columns are nullable
      expect(() => Schema.decodeSync(TablesSchema)(tables)).not.toThrow()
    })

    test('should accept tables with acyclic relationships (A -> B, C -> B)', () => {
      // GIVEN: Tables with acyclic relationship dependencies
      const tables = [
        {
          id: 1,
          name: 'table_a',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            {
              id: 2,
              name: 'table_b_ref',
              type: 'relationship' as const,
              relatedTable: 'table_b',
              relationType: 'many-to-one' as const,
            },
          ],
        },
        {
          id: 2,
          name: 'table_b',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            { id: 2, name: 'name', type: 'single-line-text' as const },
          ],
        },
        {
          id: 3,
          name: 'table_c',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            {
              id: 2,
              name: 'table_b_ref',
              type: 'relationship' as const,
              relatedTable: 'table_b',
              relationType: 'many-to-one' as const,
            },
          ],
        },
      ]

      // WHEN: Schema validation is performed
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: All tables should be accepted
      expect(result.length).toBe(3)
      expect(result[0]!.name).toBe('table_a')
      expect(result[1]!.name).toBe('table_b')
      expect(result[2]!.name).toBe('table_c')
    })

    test('should accept tables with self-referencing relationship (valid use case)', () => {
      // GIVEN: A table with a self-referencing relationship (e.g., employee -> manager)
      const tables = [
        {
          id: 1,
          name: 'employees',
          fields: [
            { id: 1, name: 'id', type: 'integer' as const, required: true },
            { id: 2, name: 'name', type: 'single-line-text' as const },
            {
              id: 3,
              name: 'manager',
              type: 'relationship' as const,
              relatedTable: 'employees',
              relationType: 'many-to-one' as const,
            },
          ],
        },
      ]

      // WHEN: Schema validation is performed
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: Table should be accepted (self-reference is not a cycle in dependency sense)
      expect(result.length).toBe(1)
      expect(result[0]!.name).toBe('employees')
    })
  })

  describe('Edge Cases', () => {
    test('should accept very large array of tables', () => {
      // GIVEN: A large array of tables
      const tables = Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        name: `table_${i + 1}`,
        fields: [
          {
            id: 1,
            name: 'field1',
            type: 'single-line-text' as const,
          },
        ],
      }))

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: All tables should be accepted
      expect(result.length).toBe(100)
      expect(result[0]!.name).toBe('table_1')
      expect(result[99]!.name).toBe('table_100')
    })

    test('should reject tables with duplicate names', () => {
      // GIVEN: Multiple tables with the same name
      const tables = [
        {
          id: 1,
          name: 'users',
          fields: [{ id: 1, name: 'email', type: 'email' as const }],
        },
        {
          id: 2,
          name: 'users', // Duplicate name
          fields: [{ id: 1, name: 'username', type: 'single-line-text' as const }],
        },
      ]

      // WHEN/THEN: The validation should fail
      expect(() => {
        Schema.decodeSync(TablesSchema)(tables)
      }).toThrow(/Table names must be unique/)
    })

    test('should accept tables with various ID values', () => {
      // GIVEN: Tables with different ID ranges
      const tables = [
        {
          id: 1,
          name: 'table_min',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        },
        {
          id: 1000,
          name: 'table_mid',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        },
        {
          id: 9_007_199_254_740_991, // MAX_SAFE_INTEGER
          name: 'table_max',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: All tables should be accepted
      expect(result.length).toBe(3)
      expect(result[0]!.id).toBe(1)
      expect(result[2]!.id).toBe(9_007_199_254_740_991)
    })

    test('should preserve order of tables', () => {
      // GIVEN: Tables in specific order
      const tables = [
        {
          id: 3,
          name: 'third',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        },
        {
          id: 1,
          name: 'first',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        },
        {
          id: 2,
          name: 'second',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: Order should be preserved (not sorted by id)
      expect(result[0]!.name).toBe('third')
      expect(result[1]!.name).toBe('first')
      expect(result[2]!.name).toBe('second')
    })

    test('should accept tables with all optional properties defined', () => {
      // GIVEN: Tables with all optional properties
      const tables = [
        {
          id: 1,
          name: 'complete_table',
          fields: [{ id: 1, name: 'field1', type: 'single-line-text' as const }],
          primaryKey: {
            type: 'simple' as const,
            field: 'field1',
          },
          unique: [{ fields: ['field1'] }],
        },
      ]

      // WHEN: The tables array is validated against the schema
      const result = Schema.decodeSync(TablesSchema)(tables)

      // THEN: All optional properties should be present
      expect(result[0]!.primaryKey).toBeDefined()
      expect(result[0]!.unique).toBeDefined()
    })
  })
})

describe('TableSchema retention', () => {
  const events = {
    id: 1,
    name: 'events',
    fields: [{ id: 1, name: 'received_at', type: 'datetime' as const }],
  }

  test('accepts a retention window on a table', () => {
    const result = Schema.decodeSync(TableSchema)({
      ...events,
      retention: { field: 'received_at', days: 30 },
    })
    expect(result.retention).toEqual({ field: 'received_at', days: 30 })
  })

  test('leaves retention unset on a table that declares none', () => {
    const result = Schema.decodeSync(TableSchema)(events)
    expect(result.retention).toBeUndefined()
  })

  test('refuses a retention window of zero days', () => {
    expect(() => Schema.decodeSync(TableSchema)({ ...events, retention: { days: 0 } })).toThrow()
  })

  test('refuses a retention field the table does not have, or of another kind', () => {
    expect(() =>
      Schema.decodeSync(TableSchema)({ ...events, retention: { field: 'arrived_at', days: 30 } })
    ).toThrow(/arrived_at/)
    const withText = {
      ...events,
      fields: [...events.fields, { id: 2, name: 'message', type: 'single-line-text' as const }],
    }
    expect(() =>
      Schema.decodeSync(TableSchema)({ ...withText, retention: { field: 'message', days: 30 } })
    ).toThrow(/message[\s\S]*datetime/)
  })
})

describe('TableSchema — label and labelPlural', () => {
  const invoiceLines = {
    name: 'invoice_lines',
    fields: [{ id: 1, name: 'description', type: 'single-line-text' as const }],
  }

  test('accepts a plain singular and plural label beside the identifier', () => {
    const result = Schema.decodeSync(TableSchema)({
      ...invoiceLines,
      label: 'Ligne de facture',
      labelPlural: 'Lignes de facture',
    })
    expect(result.name).toBe('invoice_lines')
    expect(result.label).toBe('Ligne de facture')
    expect(result.labelPlural).toBe('Lignes de facture')
  })

  test('accepts translation keys in both labels', () => {
    const result = Schema.decodeSync(TableSchema)({
      ...invoiceLines,
      label: '$t:tables.invoiceLines.one',
      labelPlural: '$t:tables.invoiceLines.other',
    })
    expect(result.label).toBe('$t:tables.invoiceLines.one')
    expect(result.labelPlural).toBe('$t:tables.invoiceLines.other')
  })

  test('leaves both unset when the author declares neither', () => {
    const result = Schema.decodeSync(TableSchema)(invoiceLines)
    expect(result.label).toBeUndefined()
    expect(result.labelPlural).toBeUndefined()
  })

  test('refuses an empty label and an empty plural label, naming each', () => {
    expect(() => Schema.decodeSync(TableSchema)({ ...invoiceLines, label: '' })).toThrow(
      /label must not be empty/
    )
    expect(() => Schema.decodeSync(TableSchema)({ ...invoiceLines, labelPlural: '' })).toThrow(
      /labelPlural must not be empty/
    )
  })
})

describe('TableSchema — description', () => {
  const base = {
    id: 1,
    name: 'contacts',
    fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
  }

  test('accepts a one-line description, leaves it optional, and refuses a line break', () => {
    const decode = Schema.decodeUnknownSync(TableSchema)
    expect(decode({ ...base, description: 'Everyone we have spoken to.' }).description).toBe(
      'Everyone we have spoken to.'
    )
    expect(decode(base).description).toBeUndefined()
    expect(() => decode({ ...base, description: 'one\ntwo' })).toThrow()
  })
})

describe('TableSchema rules', () => {
  const decode = Schema.decodeUnknownSync(TableSchema)
  const invoices = {
    id: 1,
    name: 'invoices',
    fields: [
      { id: 1, name: 'number', type: 'single-line-text' },
      { id: 2, name: 'status', type: 'single-select', options: ['draft', 'validated'] },
    ],
  }

  test('accepts a table whose rules it can judge', () => {
    const rules = [
      {
        name: 'number-frozen',
        kind: 'lock',
        when: { field: 'status', operator: 'eq', value: 'validated' },
        fields: ['number'],
      },
    ]
    expect(decode({ ...invoices, rules }).rules).toEqual(rules as never)
  })

  test('refuses a rule the table cannot judge, at the rule', () => {
    const rules = [
      {
        name: 'number-frozen',
        kind: 'lock',
        when: { field: 'status', operator: 'eq', value: 'sent' },
      },
    ]
    expect(() => decode({ ...invoices, rules })).toThrow(/not one of its options/)
  })
})

describe('TablesSchema rules across a relationship', () => {
  test('refuses a rule predicate that cannot be followed to the related table', () => {
    const tables = [
      {
        id: 1,
        name: 'invoices',
        fields: [{ id: 1, name: 'status', type: 'single-select', options: ['draft', 'paid'] }],
      },
      {
        id: 2,
        name: 'lines',
        fields: [
          {
            id: 1,
            name: 'invoice',
            type: 'relationship',
            relatedTable: 'invoices',
            relationType: 'many-to-one',
          },
        ],
        rules: [
          {
            name: 'lines-frozen',
            kind: 'lock',
            when: { field: 'invoice.state', operator: 'eq', value: 'paid' },
          },
        ],
      },
    ]
    expect(() => Schema.decodeUnknownSync(TablesSchema)(tables)).toThrow(/cannot be followed/)
  })
})

const printJobs = (formula: string) => ({
  id: 1,
  name: 'print_jobs',
  fields: [
    { id: 1, name: 'format', type: 'single-line-text' },
    { id: 2, name: 'copies', type: 'integer' },
    { id: 3, name: 'label', type: 'formula', formula, resultType: 'string' },
  ],
})
const refusal = (formula: string): string => {
  try {
    Schema.decodeSync(TableSchema)(printJobs(formula))
    return ''
  } catch (error) {
    return String(error)
  }
}

describe('TableSchema: the order of a formula refusal', () => {
  test('tells a refused function and an unknown field as before', () => {
    expect(refusal('flatten(copies)')).toContain('calls flatten(), which runs on neither')
    expect(refusal('pg_sleep(copies)')).toContain(
      "Invalid field reference: field 'pg_sleep' not found"
    )
  })

  test('tells SELECT and a foreign quoted name before a call outside the language', () => {
    expect(refusal('format((SELECT 1))')).toContain('uses SELECT, which a formula cannot use')
    expect(refusal('"pin"(copies)')).toContain('names "pin" in double quotes')
  })

  test('refuses a call under the name of a field', () => {
    expect(refusal("format('%s', copies)")).toContain(
      "Formula field 'label' of table 'print_jobs' calls format(), which is not a formula function"
    )
    expect(refusal("UPPER(format) || ' / ' || LENGTH(format)")).toBe('')
  })
})
